BEGIN;

-- Blood Bank V1: additive workflow, traceability, tenant scoping and permissions.
-- Clinical values remain configurable; no local HGH policy or compatibility
-- algorithm is encoded by this migration.

ALTER TABLE hms.blood_donors
  ADD COLUMN IF NOT EXISTS donor_type text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE hms.blood_donations
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS screening_state text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS qualification_state text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS qualified_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.blood_donations d
SET organization_id=f.organization_id
FROM hms.facilities f
WHERE f.id=d.facility_id AND d.organization_id IS NULL;

UPDATE hms.blood_donors SET eligibility_status='pending' WHERE eligibility_status IS NULL OR btrim(eligibility_status)='';

ALTER TABLE hms.blood_units
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS abo_group text,
  ADD COLUMN IF NOT EXISTS rh_d boolean,
  ADD COLUMN IF NOT EXISTS qualification_state text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.blood_units u
SET organization_id=f.organization_id
FROM hms.facilities f
WHERE f.id=u.facility_id AND u.organization_id IS NULL;

ALTER TABLE hms.blood_requests
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS admission_id uuid,
  ADD COLUMN IF NOT EXISTS requesting_department_id uuid,
  ADD COLUMN IF NOT EXISTS requesting_clinician_staff_id uuid,
  ADD COLUMN IF NOT EXISTS request_number text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.blood_requests r
SET organization_id=p.organization_id,
    facility_id=COALESCE(r.facility_id,(SELECT e.facility_id FROM hms.encounters e WHERE e.id=r.encounter_id))
FROM hms.patients p
WHERE p.id=r.patient_id AND r.organization_id IS NULL;

ALTER TABLE hms.blood_crossmatches
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS patient_id uuid,
  ADD COLUMN IF NOT EXISTS sample_reference text,
  ADD COLUMN IF NOT EXISTS laboratory_result_id uuid,
  ADD COLUMN IF NOT EXISTS abo_group text,
  ADD COLUMN IF NOT EXISTS rh_d boolean,
  ADD COLUMN IF NOT EXISTS antibody_screen_reference text,
  ADD COLUMN IF NOT EXISTS method_reference text,
  ADD COLUMN IF NOT EXISTS compatibility_interpretation text,
  ADD COLUMN IF NOT EXISTS valid_until timestamptz,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS supersedes_id uuid,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.blood_crossmatches c
SET organization_id=r.organization_id,
    facility_id=r.facility_id,
    patient_id=r.patient_id
FROM hms.blood_requests r
WHERE r.id=c.blood_request_id AND c.organization_id IS NULL;

ALTER TABLE hms.blood_issues
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS facility_id uuid,
  ADD COLUMN IF NOT EXISTS admission_id uuid,
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS emergency_issue boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_reason text,
  ADD COLUMN IF NOT EXISTS emergency_authorization_reference text,
  ADD COLUMN IF NOT EXISTS emergency_workflow_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.blood_issues i
SET organization_id=r.organization_id,
    facility_id=COALESCE(i.facility_id,r.facility_id),
    admission_id=COALESCE(i.admission_id,r.admission_id)
FROM hms.blood_requests r
WHERE r.id=i.blood_request_id AND i.organization_id IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM hms.blood_donations WHERE organization_id IS NULL)
     OR EXISTS (SELECT 1 FROM hms.blood_units WHERE organization_id IS NULL)
     OR EXISTS (SELECT 1 FROM hms.blood_requests WHERE organization_id IS NULL)
     OR EXISTS (SELECT 1 FROM hms.blood_crossmatches WHERE organization_id IS NULL)
     OR EXISTS (SELECT 1 FROM hms.blood_issues WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Blood Bank tenant backfill found a row without an owning organization; migration stopped without changing workflow data';
  END IF;
END $$;

ALTER TABLE hms.blood_donations ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.blood_units ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.blood_requests ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.blood_crossmatches ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.blood_issues ALTER COLUMN organization_id SET NOT NULL;

-- Composite parent keys make tenant ownership enforceable in the database.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='facilities_id_organization_uq' AND conrelid='hms.facilities'::regclass) THEN
    ALTER TABLE hms.facilities ADD CONSTRAINT facilities_id_organization_uq UNIQUE (id, organization_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patients_id_organization_uq' AND conrelid='hms.patients'::regclass) THEN
    ALTER TABLE hms.patients ADD CONSTRAINT patients_id_organization_uq UNIQUE (id, organization_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_donors_id_organization_uq' AND conrelid='hms.blood_donors'::regclass) THEN
    ALTER TABLE hms.blood_donors ADD CONSTRAINT blood_donors_id_organization_uq UNIQUE (id, organization_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_donations_id_tenant_uq' AND conrelid='hms.blood_donations'::regclass) THEN
    ALTER TABLE hms.blood_donations ADD CONSTRAINT blood_donations_id_tenant_uq UNIQUE (id, organization_id, facility_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_units_id_tenant_uq' AND conrelid='hms.blood_units'::regclass) THEN
    ALTER TABLE hms.blood_units ADD CONSTRAINT blood_units_id_tenant_uq UNIQUE (id, organization_id, facility_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_requests_id_tenant_uq' AND conrelid='hms.blood_requests'::regclass) THEN
    ALTER TABLE hms.blood_requests ADD CONSTRAINT blood_requests_id_tenant_uq UNIQUE (id, organization_id, patient_id, facility_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_issues_id_tenant_uq' AND conrelid='hms.blood_issues'::regclass) THEN
    ALTER TABLE hms.blood_issues ADD CONSTRAINT blood_issues_id_tenant_uq UNIQUE (id, organization_id, facility_id, patient_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_donations_tenant_fkey' AND conrelid='hms.blood_donations'::regclass) THEN
    ALTER TABLE hms.blood_donations ADD CONSTRAINT blood_donations_tenant_fkey FOREIGN KEY (donor_id, organization_id) REFERENCES hms.blood_donors(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_donations_facility_tenant_fkey' AND conrelid='hms.blood_donations'::regclass) THEN
    ALTER TABLE hms.blood_donations ADD CONSTRAINT blood_donations_facility_tenant_fkey FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_units_facility_tenant_fkey' AND conrelid='hms.blood_units'::regclass) THEN
    ALTER TABLE hms.blood_units ADD CONSTRAINT blood_units_facility_tenant_fkey FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_units_donation_tenant_fkey' AND conrelid='hms.blood_units'::regclass) THEN
    ALTER TABLE hms.blood_units ADD CONSTRAINT blood_units_donation_tenant_fkey FOREIGN KEY (donation_id, organization_id, facility_id) REFERENCES hms.blood_donations(id, organization_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_requests_patient_tenant_fkey' AND conrelid='hms.blood_requests'::regclass) THEN
    ALTER TABLE hms.blood_requests ADD CONSTRAINT blood_requests_patient_tenant_fkey FOREIGN KEY (patient_id, organization_id) REFERENCES hms.patients(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_requests_facility_tenant_fkey' AND conrelid='hms.blood_requests'::regclass) THEN
    ALTER TABLE hms.blood_requests ADD CONSTRAINT blood_requests_facility_tenant_fkey FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_crossmatches_request_tenant_fkey' AND conrelid='hms.blood_crossmatches'::regclass) THEN
    ALTER TABLE hms.blood_crossmatches ADD CONSTRAINT blood_crossmatches_request_tenant_fkey FOREIGN KEY (blood_request_id, organization_id, patient_id, facility_id) REFERENCES hms.blood_requests(id, organization_id, patient_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_crossmatches_unit_tenant_fkey' AND conrelid='hms.blood_crossmatches'::regclass) THEN
    ALTER TABLE hms.blood_crossmatches ADD CONSTRAINT blood_crossmatches_unit_tenant_fkey FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_issues_request_tenant_fkey' AND conrelid='hms.blood_issues'::regclass) THEN
    ALTER TABLE hms.blood_issues ADD CONSTRAINT blood_issues_request_tenant_fkey FOREIGN KEY (blood_request_id, organization_id, patient_id, facility_id) REFERENCES hms.blood_requests(id, organization_id, patient_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_issues_unit_tenant_fkey' AND conrelid='hms.blood_issues'::regclass) THEN
    ALTER TABLE hms.blood_issues ADD CONSTRAINT blood_issues_unit_tenant_fkey FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id) NOT VALID;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS hms.blood_component_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES hms.organizations(id),
  facility_id uuid,
  code text NOT NULL,
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (facility_id IS NULL OR organization_id IS NOT NULL),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS blood_component_types_global_code_uq ON hms.blood_component_types(code) WHERE organization_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS blood_component_types_org_code_uq ON hms.blood_component_types(organization_id, code) WHERE organization_id IS NOT NULL AND facility_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS blood_component_types_facility_code_uq ON hms.blood_component_types(organization_id, facility_id, code) WHERE facility_id IS NOT NULL;
INSERT INTO hms.blood_component_types (code, display_name) VALUES
  ('red_cell_product','Red-cell product'),
  ('platelet_product','Platelet product'),
  ('plasma_product','Plasma product'),
  ('cryoprecipitate','Cryoprecipitate'),
  ('whole_blood','Whole blood'),
  ('other','Other configured product')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS hms.blood_facility_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  policy_key text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  validation_status text NOT NULL DEFAULT 'RESEARCH_BASELINE_PENDING_LOCAL_CLINICAL_VALIDATION',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_staff_id uuid REFERENCES hms.staff(id),
  updated_by_user_id uuid REFERENCES hms.app_users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id),
  UNIQUE (organization_id, facility_id, policy_key)
);

CREATE TABLE IF NOT EXISTS hms.blood_donor_eligibility_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  eligibility_status text NOT NULL CHECK (eligibility_status IN ('eligible','deferred','ineligible')),
  reason text,
  effective_until timestamptz,
  assessed_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  assessed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  assessed_at timestamptz NOT NULL DEFAULT now(),
  supersedes_id uuid REFERENCES hms.blood_donor_eligibility_assessments(id),
  FOREIGN KEY (donor_id, organization_id) REFERENCES hms.blood_donors(id, organization_id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_donor_facility_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  granted_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  granted_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (donor_id, facility_id),
  FOREIGN KEY (donor_id, organization_id) REFERENCES hms.blood_donors(id, organization_id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id)
);
CREATE INDEX IF NOT EXISTS blood_donor_facility_access_scope_idx ON hms.blood_donor_facility_access(organization_id,facility_id,active,donor_id);

CREATE TABLE IF NOT EXISTS hms.blood_donation_screening_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  test_code text NOT NULL,
  specimen_reference text,
  laboratory_result_id uuid REFERENCES hms.lab_results(id),
  external_result_reference text,
  result text,
  interpretation text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','completed','invalidated')),
  performed_at timestamptz,
  performed_by_staff_id uuid REFERENCES hms.staff(id),
  recorded_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (donation_id, organization_id, facility_id) REFERENCES hms.blood_donations(id, organization_id, facility_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_donation_qualification_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('qualified','deferred','rejected')),
  reason text,
  decided_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  decided_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (donation_id, organization_id, facility_id) REFERENCES hms.blood_donations(id, organization_id, facility_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_unit_qualification_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_unit_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('qualified','deferred','rejected')),
  reason text,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_grouping_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  patient_id uuid,
  donor_id uuid,
  blood_unit_id uuid,
  laboratory_result_id uuid REFERENCES hms.lab_results(id),
  source_reference text NOT NULL,
  abo_group text CHECK (abo_group IS NULL OR abo_group IN ('A','B','AB','O')),
  rh_d boolean,
  verification_state text NOT NULL CHECK (verification_state IN ('unverified','verified','conflicting')),
  verified_by_staff_id uuid REFERENCES hms.staff(id),
  verified_by_user_id uuid REFERENCES hms.app_users(id),
  verified_at timestamptz,
  conflicting_result boolean NOT NULL DEFAULT false,
  recorded_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((patient_id IS NOT NULL)::integer + (donor_id IS NOT NULL)::integer + (blood_unit_id IS NOT NULL)::integer = 1),
  CHECK (verification_state <> 'verified' OR (abo_group IS NOT NULL AND rh_d IS NOT NULL AND verified_by_staff_id IS NOT NULL AND verified_at IS NOT NULL)),
  FOREIGN KEY (patient_id, organization_id) REFERENCES hms.patients(id, organization_id),
  FOREIGN KEY (donor_id, organization_id) REFERENCES hms.blood_donors(id, organization_id),
  FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id),
  FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_unit_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  blood_unit_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN ('collected','processing','quarantined','reviewed','released','reserved','reservation_released','issued','received','returned','discarded','expired','corrected')),
  from_status text,
  to_status text,
  from_location_id uuid,
  to_location_id uuid,
  blood_request_id uuid REFERENCES hms.blood_requests(id),
  blood_issue_id uuid REFERENCES hms.blood_issues(id),
  reservation_id uuid,
  reason text,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id),
  FOREIGN KEY (from_location_id) REFERENCES hms.locations(id),
  FOREIGN KEY (to_location_id) REFERENCES hms.locations(id)
);

CREATE TABLE IF NOT EXISTS hms.blood_unit_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL,
  blood_request_id uuid NOT NULL,
  blood_unit_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','expired','consumed')),
  expires_at timestamptz,
  reserved_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  reserved_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by_staff_id uuid REFERENCES hms.staff(id),
  release_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (blood_request_id, organization_id, patient_id, facility_id) REFERENCES hms.blood_requests(id, organization_id, patient_id, facility_id),
  FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id),
  FOREIGN KEY (patient_id, organization_id) REFERENCES hms.patients(id, organization_id)
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_unit_movements_reservation_fkey' AND conrelid='hms.blood_unit_movements'::regclass) THEN
    ALTER TABLE hms.blood_unit_movements ADD CONSTRAINT blood_unit_movements_reservation_fkey FOREIGN KEY (reservation_id) REFERENCES hms.blood_unit_reservations(id) NOT VALID;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS blood_unit_reservations_one_active_unit_uq ON hms.blood_unit_reservations(blood_unit_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS blood_unit_reservations_request_idx ON hms.blood_unit_reservations(organization_id,facility_id,blood_request_id,status);

CREATE TABLE IF NOT EXISTS hms.blood_request_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_request_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','rejected','cancelled')),
  reason text,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (blood_request_id, organization_id, patient_id, facility_id) REFERENCES hms.blood_requests(id, organization_id, patient_id, facility_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_issue_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_issue_id uuid NOT NULL REFERENCES hms.blood_issues(id),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  received_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  receiving_area text,
  condition text,
  exception_note text,
  reason text,
  received_at timestamptz NOT NULL DEFAULT now(),
  recorded_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  UNIQUE (blood_issue_id)
);

CREATE TABLE IF NOT EXISTS hms.blood_transfusions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  blood_issue_id uuid NOT NULL REFERENCES hms.blood_issues(id),
  blood_unit_id uuid NOT NULL REFERENCES hms.blood_units(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  admission_id uuid REFERENCES hms.admissions(id),
  component_type text NOT NULL,
  clinical_location text,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','in_progress','completed','aborted')),
  started_at timestamptz,
  completed_at timestamptz,
  aborted_at timestamptz,
  abort_reason text,
  administering_staff_id uuid REFERENCES hms.staff(id),
  administering_user_id uuid REFERENCES hms.app_users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (blood_issue_id)
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusions_id_tenant_uq' AND conrelid='hms.blood_transfusions'::regclass) THEN
    ALTER TABLE hms.blood_transfusions ADD CONSTRAINT blood_transfusions_id_tenant_uq UNIQUE (id, organization_id, facility_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS blood_transfusions_patient_history_idx ON hms.blood_transfusions(organization_id,patient_id,started_at DESC,id);
CREATE INDEX IF NOT EXISTS blood_transfusions_facility_status_idx ON hms.blood_transfusions(organization_id,facility_id,status,created_at DESC);

CREATE TABLE IF NOT EXISTS hms.blood_transfusion_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfusion_id uuid NOT NULL REFERENCES hms.blood_transfusions(id),
  check_code text NOT NULL,
  passed boolean NOT NULL,
  evidence_reference text,
  notes text,
  verified_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  verified_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS blood_transfusion_verifications_transfusion_idx ON hms.blood_transfusion_verifications(transfusion_id,check_code,verified_at DESC);

CREATE TABLE IF NOT EXISTS hms.blood_transfusion_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfusion_id uuid NOT NULL REFERENCES hms.blood_transfusions(id),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  observed_at timestamptz NOT NULL DEFAULT now(),
  observation_type text NOT NULL,
  value numeric,
  value_text text,
  unit text,
  note text,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (value IS NOT NULL OR value_text IS NOT NULL OR note IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS blood_transfusion_observations_timeline_idx ON hms.blood_transfusion_observations(transfusion_id,observed_at,id);

CREATE TABLE IF NOT EXISTS hms.blood_transfusion_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfusion_id uuid NOT NULL REFERENCES hms.blood_transfusions(id),
  blood_issue_id uuid NOT NULL REFERENCES hms.blood_issues(id),
  blood_unit_id uuid NOT NULL REFERENCES hms.blood_units(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  detected_at timestamptz NOT NULL,
  classification text NOT NULL,
  severity text,
  signs_symptoms text NOT NULL,
  actions_taken text,
  transfusion_state text,
  investigation_state text NOT NULL DEFAULT 'open' CHECK (investigation_state IN ('open','investigating','closed')),
  reviewer_staff_id uuid REFERENCES hms.staff(id),
  reviewed_at timestamptz,
  outcome text,
  closed_at timestamptz,
  reported_by_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  reported_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS blood_transfusion_reactions_patient_idx ON hms.blood_transfusion_reactions(organization_id,patient_id,detected_at DESC);
CREATE INDEX IF NOT EXISTS blood_transfusion_reactions_open_idx ON hms.blood_transfusion_reactions(organization_id,facility_id,investigation_state,detected_at);

CREATE TABLE IF NOT EXISTS hms.blood_record_amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  resource_type text NOT NULL,
  resource_id uuid NOT NULL,
  correction jsonb NOT NULL,
  reason text NOT NULL,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  reviewed_by_staff_id uuid REFERENCES hms.staff(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hms.blood_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  operation text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
  outcome jsonb,
  resource_type text,
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (organization_id,actor_user_id,operation,idempotency_key),
  CHECK ((status='pending' AND completed_at IS NULL) OR (status='completed' AND completed_at IS NOT NULL AND outcome IS NOT NULL))
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_requests_encounter_patient_facility_fkey' AND conrelid='hms.blood_requests'::regclass) THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='encounters_id_patient_facility_uq' AND conrelid='hms.encounters'::regclass) THEN
      ALTER TABLE hms.encounters ADD CONSTRAINT encounters_id_patient_facility_uq UNIQUE (id, patient_id, facility_id);
    END IF;
    ALTER TABLE hms.blood_requests ADD CONSTRAINT blood_requests_encounter_patient_facility_fkey FOREIGN KEY (encounter_id, patient_id, facility_id) REFERENCES hms.encounters(id, patient_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusions_issue_tenant_fkey' AND conrelid='hms.blood_transfusions'::regclass) THEN
    ALTER TABLE hms.blood_transfusions ADD CONSTRAINT blood_transfusions_issue_tenant_fkey FOREIGN KEY (blood_issue_id, organization_id, facility_id, patient_id) REFERENCES hms.blood_issues(id, organization_id, facility_id, patient_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusions_unit_tenant_fkey' AND conrelid='hms.blood_transfusions'::regclass) THEN
    ALTER TABLE hms.blood_transfusions ADD CONSTRAINT blood_transfusions_unit_tenant_fkey FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusions_patient_tenant_fkey' AND conrelid='hms.blood_transfusions'::regclass) THEN
    ALTER TABLE hms.blood_transfusions ADD CONSTRAINT blood_transfusions_patient_tenant_fkey FOREIGN KEY (patient_id, organization_id) REFERENCES hms.patients(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusions_facility_tenant_fkey' AND conrelid='hms.blood_transfusions'::regclass) THEN
    ALTER TABLE hms.blood_transfusions ADD CONSTRAINT blood_transfusions_facility_tenant_fkey FOREIGN KEY (facility_id, organization_id) REFERENCES hms.facilities(id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusion_reactions_transfusion_tenant_fkey' AND conrelid='hms.blood_transfusion_reactions'::regclass) THEN
    ALTER TABLE hms.blood_transfusion_reactions ADD CONSTRAINT blood_transfusion_reactions_transfusion_tenant_fkey FOREIGN KEY (transfusion_id, organization_id, facility_id) REFERENCES hms.blood_transfusions(id, organization_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusion_reactions_issue_tenant_fkey' AND conrelid='hms.blood_transfusion_reactions'::regclass) THEN
    ALTER TABLE hms.blood_transfusion_reactions ADD CONSTRAINT blood_transfusion_reactions_issue_tenant_fkey FOREIGN KEY (blood_issue_id, organization_id, facility_id, patient_id) REFERENCES hms.blood_issues(id, organization_id, facility_id, patient_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusion_reactions_unit_tenant_fkey' AND conrelid='hms.blood_transfusion_reactions'::regclass) THEN
    ALTER TABLE hms.blood_transfusion_reactions ADD CONSTRAINT blood_transfusion_reactions_unit_tenant_fkey FOREIGN KEY (blood_unit_id, organization_id, facility_id) REFERENCES hms.blood_units(id, organization_id, facility_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='blood_transfusion_reactions_patient_tenant_fkey' AND conrelid='hms.blood_transfusion_reactions'::regclass) THEN
    ALTER TABLE hms.blood_transfusion_reactions ADD CONSTRAINT blood_transfusion_reactions_patient_tenant_fkey FOREIGN KEY (patient_id, organization_id) REFERENCES hms.patients(id, organization_id) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS blood_donations_facility_qualification_idx ON hms.blood_donations(organization_id,facility_id,qualification_state,collected_at DESC);
CREATE INDEX IF NOT EXISTS blood_units_inventory_idx ON hms.blood_units(organization_id,facility_id,status,expires_at,unit_number);
CREATE INDEX IF NOT EXISTS blood_requests_facility_status_idx ON hms.blood_requests(organization_id,facility_id,status,requested_at DESC);
CREATE INDEX IF NOT EXISTS blood_crossmatches_request_unit_status_idx ON hms.blood_crossmatches(organization_id,facility_id,blood_request_id,blood_unit_id,status,valid_until DESC);
CREATE INDEX IF NOT EXISTS blood_issues_facility_status_idx ON hms.blood_issues(organization_id,facility_id,status,issued_at DESC);
CREATE INDEX IF NOT EXISTS blood_unit_movements_unit_history_idx ON hms.blood_unit_movements(organization_id,facility_id,blood_unit_id,occurred_at DESC,id);
CREATE UNIQUE INDEX IF NOT EXISTS blood_requests_facility_number_uq ON hms.blood_requests(organization_id,facility_id,request_number) WHERE request_number IS NOT NULL;

CREATE OR REPLACE FUNCTION hms.blood_reject_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Blood Bank history rows are append-only' USING ERRCODE='55000';
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'blood_unit_movements','blood_donor_eligibility_assessments',
    'blood_donation_screening_evidence','blood_donation_qualification_history',
    'blood_unit_qualification_history','blood_grouping_results','blood_request_decisions','blood_issue_receipts',
    'blood_transfusion_verifications','blood_transfusion_observations',
    'blood_record_amendments'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON hms.%I', table_name || '_immutable', table_name);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON hms.%I FOR EACH ROW EXECUTE FUNCTION hms.blood_reject_history_mutation()', table_name || '_immutable', table_name);
  END LOOP;
END $$;

INSERT INTO hms.permissions(code,name,module,description) VALUES
 ('blood_donors.read','Read Blood Donors','Blood Bank','Read donor records'),
 ('blood_donors.create','Create Blood Donors','Blood Bank','Register donors'),
 ('blood_donors.update','Update Blood Donors','Blood Bank','Update donor demographics'),
 ('blood_donors.delete','Delete Blood Donors','Blood Bank','Delete eligible donor records'),
 ('blood_donations.read','Read Blood Donations','Blood Bank','Read donation records'),
 ('blood_donations.create','Create Blood Donations','Blood Bank','Register donations'),
 ('blood_donations.update','Update Blood Donations','Blood Bank','Update donation records'),
 ('blood_donations.delete','Delete Blood Donations','Blood Bank','Delete eligible donation records'),
 ('blood_units.read','Read Blood Units','Blood Bank','Read units and inventory'),
 ('blood_units.create','Create Blood Units','Blood Bank','Register units'),
 ('blood_units.update','Update Blood Units','Blood Bank','Update non-lifecycle unit fields'),
 ('blood_units.quarantine','Quarantine Blood Units','Blood Bank','Quarantine units'),
 ('blood_units.release','Release Blood Units','Blood Bank','Release qualified units'),
 ('blood_units.dispose','Dispose Blood Units','Blood Bank','Discard units'),
 ('blood_units.reserve','Reserve Blood Units','Blood Bank','Reserve units for requests'),
 ('blood_units.expire','Expire Blood Units','Blood Bank','Mark expired units unavailable'),
 ('blood_units.review','Review Blood Units','Blood Bank','Record unit review'),
 ('blood_requests.read','Read Blood Requests','Blood Bank','Read requests'),
 ('blood_requests.create','Create Blood Requests','Blood Bank','Create requests'),
 ('blood_requests.update','Update Blood Requests','Blood Bank','Update draft requests'),
 ('blood_requests.approve','Approve Blood Requests','Blood Bank','Approve requests'),
 ('blood_requests.reject','Reject Blood Requests','Blood Bank','Reject requests'),
 ('blood_requests.cancel','Cancel Blood Requests','Blood Bank','Cancel requests'),
 ('blood_crossmatches.read','Read Blood Crossmatches','Blood Bank','Read crossmatch records'),
 ('blood_crossmatches.create','Create Blood Crossmatches','Blood Bank','Record crossmatch results'),
 ('blood_crossmatches.update','Update Blood Crossmatches','Blood Bank','Update draft crossmatches'),
 ('blood_issues.read','Read Blood Issues','Blood Bank','Read issued units'),
 ('blood_issues.create','Issue Blood Units','Blood Bank','Issue reserved units'),
 ('blood_issues.update','Update Blood Issues','Blood Bank','Update non-final issue notes'),
 ('blood_issues.return','Return Blood Units','Blood Bank','Record returns'),
 ('blood_issues.receive','Receive Blood Units','Blood Bank','Record clinical receipt'),
 ('blood_issues.emergency','Emergency Blood Issue','Blood Bank','Use the configured emergency issue action'),
 ('blood_screening.read','Read Blood Screening','Blood Bank','Read screening evidence'),
 ('blood_screening.create','Record Blood Screening','Blood Bank','Record screening evidence'),
 ('blood_screening.qualify','Qualify Blood Donations','Blood Bank','Record qualification decisions'),
 ('blood_grouping.read','Read Blood Grouping','Blood Bank','Read verified grouping results'),
 ('blood_grouping.record','Record Blood Grouping','Blood Bank','Record grouping results'),
 ('blood_reservations.read','Read Blood Reservations','Blood Bank','Read unit reservations'),
 ('blood_reservations.create','Create Blood Reservations','Blood Bank','Reserve units'),
 ('blood_reservations.release','Release Blood Reservations','Blood Bank','Release reservations'),
 ('blood_transfusions.read','Read Transfusions','Blood Bank','Read transfusions'),
 ('blood_transfusions.create','Create Transfusions','Blood Bank','Create transfusion records'),
 ('blood_transfusions.update','Update Transfusions','Blood Bank','Record verification and observations'),
 ('blood_transfusions.start','Start Transfusions','Blood Bank','Start administration'),
 ('blood_transfusions.complete','Complete Transfusions','Blood Bank','Complete administration'),
 ('blood_transfusions.cancel','Abort Transfusions','Blood Bank','Abort administration'),
 ('blood_reactions.read','Read Transfusion Reactions','Blood Bank','Read reaction reports'),
 ('blood_reactions.create','Report Transfusion Reactions','Blood Bank','Create reaction reports'),
 ('blood_reactions.update','Investigate Transfusion Reactions','Blood Bank','Update investigation state'),
 ('blood_reactions.close','Close Transfusion Reactions','Blood Bank','Close reviewed reactions'),
 ('blood_policies.read','Read Blood Bank Policy','Blood Bank','Read facility configuration'),
 ('blood_policies.manage','Manage Blood Bank Policy','Blood Bank','Configure facility workflow values'),
 ('blood_components.manage','Manage Blood Components','Blood Bank','Configure component types'),
 ('blood_traceability.read','Read Blood Traceability','Blood Bank','Read restricted donor-to-recipient traceability')
ON CONFLICT (code) DO NOTHING;

COMMIT;
