-- Synthetic baseline for the Laboratory database integration test.
-- Columns and relations follow the application SQL contracts in src/modules.
-- This fixture is installed only in the isolated TEST Supabase project.
CREATE SCHEMA hms;

CREATE TABLE hms.organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Africa/Nairobi',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.facilities (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  name text NOT NULL
);

CREATE TABLE hms.departments (
  id uuid PRIMARY KEY,
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  name text NOT NULL
);

CREATE TABLE hms.patients (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  medical_record_number text,
  first_name text NOT NULL,
  middle_name text,
  last_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);

CREATE TABLE hms.encounters (
  id uuid PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.service_requests (
  id uuid PRIMARY KEY,
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  request_type text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL UNIQUE,
  username text,
  email text,
  phone text,
  status text NOT NULL DEFAULT 'active',
  last_login_at timestamptz,
  locale text DEFAULT 'en',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.staff (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  user_id uuid NOT NULL REFERENCES hms.app_users(id),
  first_name text NOT NULL,
  last_name text NOT NULL,
  display_name text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, organization_id)
);

CREATE TABLE hms.roles (
  id uuid PRIMARY KEY,
  organization_id uuid REFERENCES hms.organizations(id),
  code text NOT NULL,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  is_system_role boolean NOT NULL DEFAULT false,
  UNIQUE (organization_id, code)
);

CREATE TABLE hms.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  module text NOT NULL,
  description text NOT NULL
);

CREATE TABLE hms.role_permissions (
  role_id uuid NOT NULL REFERENCES hms.roles(id),
  permission_id uuid NOT NULL REFERENCES hms.permissions(id),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE hms.user_roles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES hms.app_users(id),
  role_id uuid NOT NULL REFERENCES hms.roles(id),
  facility_id uuid,
  department_id uuid,
  active boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz
);

CREATE TABLE hms.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  user_id uuid NOT NULL REFERENCES hms.app_users(id),
  patient_id uuid REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  old_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.lab_test_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  code text NOT NULL,
  name text NOT NULL,
  category text,
  specimen_type text,
  unit text,
  reference_range_text text,
  turnaround_minutes integer,
  price numeric(12,2),
  active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);

CREATE TABLE hms.lab_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_request_id uuid REFERENCES hms.service_requests(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  test_id uuid REFERENCES hms.lab_test_catalog(id),
  status text NOT NULL DEFAULT 'draft',
  ordered_at timestamptz NOT NULL DEFAULT now(),
  specimen_required boolean NOT NULL DEFAULT true,
  instructions text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.specimens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  lab_order_id uuid REFERENCES hms.lab_orders(id),
  accession_number text NOT NULL,
  specimen_type text NOT NULL,
  body_site text,
  collected_by_staff_id uuid REFERENCES hms.staff(id),
  collected_at timestamptz,
  received_by_staff_id uuid REFERENCES hms.staff(id),
  received_at timestamptz,
  status text NOT NULL DEFAULT 'pending',
  rejection_reason text,
  container_type text,
  volume numeric(12,3),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE hms.lab_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_order_id uuid NOT NULL REFERENCES hms.lab_orders(id),
  specimen_id uuid REFERENCES hms.specimens(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  result_status text NOT NULL DEFAULT 'draft',
  result_text text,
  conclusion text,
  performed_by_staff_id uuid REFERENCES hms.staff(id),
  verified_by_staff_id uuid REFERENCES hms.staff(id),
  resulted_at timestamptz,
  verified_at timestamptz,
  critical_result boolean NOT NULL DEFAULT false,
  critical_notified_at timestamptz,
  critical_notified_to_staff_id uuid REFERENCES hms.staff(id),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hms.lab_result_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_result_id uuid NOT NULL REFERENCES hms.lab_results(id),
  analyte_code text,
  analyte_name text NOT NULL,
  value_numeric numeric,
  value_text text,
  unit text,
  reference_low numeric,
  reference_high numeric,
  reference_text text,
  interpretation text,
  abnormal_flag text,
  sort_order integer NOT NULL DEFAULT 0
);

INSERT INTO hms.organizations (id, name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Hargeisa Test Hospital'),
  ('a0000000-0000-4000-8000-000000000002', 'Test Hospital B');

INSERT INTO hms.facilities (id, organization_id, name) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Test Facility A'),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Test Facility B');

INSERT INTO hms.patients (id, organization_id, medical_record_number, first_name, last_name) VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'TEST-A-001', 'Test Patient A', 'Synthetic'),
  ('a2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'TEST-B-001', 'Test Patient B', 'Synthetic');

INSERT INTO hms.encounters (id, patient_id, facility_id) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002');

INSERT INTO hms.app_users (id, auth_user_id, username) VALUES
  ('a4000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'test_a_lab_user'),
  ('a4000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002', 'test_b_lab_user'),
  ('a4000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-000000000003', 'test_b_verifier'),
  ('a4000000-0000-4000-8000-000000000004', 'a5000000-0000-4000-8000-000000000004', 'test_b_unauthorized');

INSERT INTO hms.staff (id, organization_id, user_id, first_name, last_name, display_name) VALUES
  ('a6000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'Test', 'A Staff', 'Test A Staff'),
  ('a6000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000002', 'Test', 'B Lab', 'Test B Lab'),
  ('a6000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000003', 'Test', 'B Verifier', 'Test B Verifier'),
  ('a6000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000004', 'Test', 'B User', 'Test B User');

INSERT INTO hms.roles (id, organization_id, code, name) VALUES
  ('a7000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'test_lab_user', 'Test A Laboratory User'),
  ('a7000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'test_lab_user', 'Test B Laboratory User'),
  ('a7000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'test_verifier', 'Test B Verifier'),
  ('a7000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', 'test_unauthorized', 'Test B Unauthorized');

INSERT INTO hms.user_roles (id, user_id, role_id) VALUES
  ('a8000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000001'),
  ('a8000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-000000000002'),
  ('a8000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-000000000003', 'a7000000-0000-4000-8000-000000000003'),
  ('a8000000-0000-4000-8000-000000000004', 'a4000000-0000-4000-8000-000000000004', 'a7000000-0000-4000-8000-000000000004');

INSERT INTO hms.permissions (id, code, name, module, description) VALUES
  ('a9000000-0000-4000-8000-000000000001', 'lab_orders.delete', 'Delete laboratory orders', 'laboratory', 'Legacy compatibility permission; not granted.');

INSERT INTO hms.lab_test_catalog (id, organization_id, code, name, category, specimen_type, unit, reference_range_text, active) VALUES
  ('ab000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'CBC-P14-001', 'Complete Blood Count', 'Hematology', 'Whole blood', 'panel', 'See analytes', true),
  ('ab000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'GLU-TEST-001', 'Glucose', 'Chemistry', 'Serum', 'mmol/L', '3.9-6.1', true),
  ('ab000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'CREAT-TEST-001', 'Creatinine', 'Chemistry', 'Serum', 'umol/L', '53-115', true);

INSERT INTO hms.service_requests (id, facility_id, patient_id, encounter_id, request_type) VALUES
  ('ac000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'laboratory'),
  ('ac000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'laboratory');

INSERT INTO hms.lab_orders (id, service_request_id, patient_id, encounter_id, test_id, status, ordered_at, specimen_required, instructions) VALUES
  ('b1000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', NULL, 'completed', now() - interval '2 days', true, 'Synthetic legacy order without catalog test.'),
  ('b1000000-0000-4000-8000-000000000002', 'ac000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-000000000001', 'ordered', now() - interval '1 day', true, 'Synthetic legacy CBC order.');

INSERT INTO hms.specimens (id, patient_id, encounter_id, lab_order_id, accession_number, specimen_type, collected_by_staff_id, collected_at, received_by_staff_id, received_at, status, container_type, volume) VALUES
  ('b2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000001', 'TEST-B-ACC-001', 'Blood', 'a6000000-0000-4000-8000-000000000002', now() - interval '2 days', 'a6000000-0000-4000-8000-000000000002', now() - interval '2 days', 'collected', 'EDTA tube', 3.0),
  ('b2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'TEST-B-ACC-002', 'Whole blood', 'a6000000-0000-4000-8000-000000000002', now() - interval '1 day', 'a6000000-0000-4000-8000-000000000002', now() - interval '1 day', 'received', 'EDTA tube', 3.0);

INSERT INTO hms.lab_results (id, lab_order_id, specimen_id, patient_id, encounter_id, result_status, result_text, conclusion, performed_by_staff_id, verified_by_staff_id, resulted_at, verified_at, critical_result) VALUES
  ('b3000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'final', 'Legacy result A', 'Synthetic', 'a6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000003', now() - interval '2 days', now() - interval '2 days', false),
  ('b3000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000002', 'final', 'Legacy CBC result B', 'Synthetic', 'a6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000003', now() - interval '1 day', now() - interval '1 day', false);

INSERT INTO hms.lab_result_items (id, lab_result_id, analyte_code, analyte_name, value_numeric, unit, reference_text, sort_order) VALUES
  ('b4000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'LEGACY-A-1', 'Legacy analyte A1', 1, 'unit', NULL, 0),
  ('b4000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000001', 'LEGACY-A-2', 'Legacy analyte A2', 2, 'unit', NULL, 1),
  ('b4000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 'HGB', 'Hemoglobin', 13.2, 'g/dL', '12-16', 0),
  ('b4000000-0000-4000-8000-000000000004', 'b3000000-0000-4000-8000-000000000002', 'WBC', 'White blood cells', 6.0, '10^9/L', '4-11', 1),
  ('b4000000-0000-4000-8000-000000000005', 'b3000000-0000-4000-8000-000000000002', 'PLT', 'Platelets', 250, '10^9/L', '150-400', 2);

-- The repository contains no canonical base-schema migration. The following
-- additional contracts are taken from the target modules' SQL repositories
-- and the 20260925 pharmacy-inventory migration; this is a focused application
-- replica, not a claim to be a full production schema dump.
ALTER TABLE hms.facilities ADD COLUMN code text, ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE hms.departments ADD COLUMN code text, ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE hms.encounters
  ADD COLUMN encounter_number text,
  ADD COLUMN department_id uuid REFERENCES hms.departments(id),
  ADD COLUMN attending_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN encounter_type text NOT NULL DEFAULT 'outpatient',
  ADD COLUMN status text NOT NULL DEFAULT 'in_progress',
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE hms.staff
  ADD COLUMN job_title text,
  ADD COLUMN employment_status text NOT NULL DEFAULT 'active';
ALTER TABLE hms.service_requests
  ADD COLUMN request_number text,
  ADD COLUMN category text,
  ADD COLUMN service_code text,
  ADD COLUMN service_name text,
  ADD COLUMN intent text NOT NULL DEFAULT 'order',
  ADD COLUMN priority text NOT NULL DEFAULT 'routine',
  ADD COLUMN requested_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN requested_department_id uuid REFERENCES hms.departments(id),
  ADD COLUMN performer_department_id uuid REFERENCES hms.departments(id),
  ADD COLUMN performer_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN requested_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN scheduled_at timestamptz,
  ADD COLUMN reason text,
  ADD COLUMN clinical_information text,
  ADD COLUMN instructions text,
  ADD COLUMN completed_at timestamptz,
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancellation_reason text,
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hms.roles ADD COLUMN description text;

CREATE TABLE hms.number_sequences (
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  sequence_key text NOT NULL,
  prefix text,
  next_value bigint NOT NULL DEFAULT 1,
  padding integer NOT NULL DEFAULT 6,
  reset_period text,
  PRIMARY KEY (organization_id, facility_id, sequence_key)
);
CREATE TABLE hms.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  department_id uuid REFERENCES hms.departments(id),
  code text,
  name text NOT NULL,
  location_type text,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE hms.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  department_id uuid REFERENCES hms.departments(id),
  provider_staff_id uuid REFERENCES hms.staff(id),
  location_id uuid REFERENCES hms.locations(id),
  appointment_type text NOT NULL,
  service_code text,
  reason text,
  status text NOT NULL DEFAULT 'scheduled',
  priority text NOT NULL DEFAULT 'routine',
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  arrived_at timestamptz,
  checked_in_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_by uuid REFERENCES hms.app_users(id),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.provider_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  staff_id uuid NOT NULL REFERENCES hms.staff(id),
  department_id uuid REFERENCES hms.departments(id),
  location_id uuid REFERENCES hms.locations(id),
  weekday integer,
  starts_at time,
  ends_at time,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE hms.clinical_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  author_staff_id uuid REFERENCES hms.staff(id),
  note_type text NOT NULL,
  title text,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  signed_at timestamptz,
  signed_by uuid REFERENCES hms.staff(id),
  amended_from_note_id uuid REFERENCES hms.clinical_notes(id),
  confidential boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  admission_number text NOT NULL UNIQUE,
  admitted_by_staff_id uuid REFERENCES hms.staff(id),
  admission_type text,
  admission_source text,
  admission_reason text,
  admitted_at timestamptz NOT NULL,
  expected_discharge_at timestamptz,
  discharged_at timestamptz,
  discharge_disposition text,
  status text NOT NULL DEFAULT 'admitted',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.discharges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admission_id uuid NOT NULL REFERENCES hms.admissions(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid NOT NULL REFERENCES hms.encounters(id),
  discharged_by_staff_id uuid REFERENCES hms.staff(id),
  discharged_at timestamptz NOT NULL,
  disposition text,
  summary text,
  instructions text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.wards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  department_id uuid REFERENCES hms.departments(id), location_id uuid REFERENCES hms.locations(id),
  code text, name text NOT NULL, active boolean NOT NULL DEFAULT true
);
CREATE TABLE hms.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ward_id uuid NOT NULL REFERENCES hms.wards(id),
  code text, name text NOT NULL, active boolean NOT NULL DEFAULT true
);
CREATE TABLE hms.beds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ward_id uuid NOT NULL REFERENCES hms.wards(id),
  room_id uuid REFERENCES hms.rooms(id), location_id uuid REFERENCES hms.locations(id),
  code text NOT NULL, status text NOT NULL DEFAULT 'available'
);
CREATE TABLE hms.bed_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admission_id uuid NOT NULL REFERENCES hms.admissions(id),
  bed_id uuid NOT NULL REFERENCES hms.beds(id), assigned_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz, status text NOT NULL DEFAULT 'active'
);

CREATE TABLE hms.medications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  code text NOT NULL, generic_name text NOT NULL, brand_name text, dosage_form text, strength text,
  route text, manufacturer text, controlled_class text, active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, code)
);
CREATE TABLE hms.medication_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id), medication_id uuid NOT NULL REFERENCES hms.medications(id),
  prescription_number text, status text NOT NULL DEFAULT 'active', intent text NOT NULL DEFAULT 'order',
  priority text NOT NULL DEFAULT 'routine', requested_by_staff_id uuid REFERENCES hms.staff(id),
  authored_at timestamptz NOT NULL DEFAULT now(), dosage_instruction text, quantity numeric,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.medication_dispenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), medication_request_id uuid REFERENCES hms.medication_requests(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id), medication_id uuid NOT NULL REFERENCES hms.medications(id),
  dispensed_by_staff_id uuid REFERENCES hms.staff(id), quantity numeric NOT NULL,
  status text NOT NULL DEFAULT 'completed', dispensed_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE hms.medication_administrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), medication_request_id uuid REFERENCES hms.medication_requests(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id), medication_id uuid NOT NULL REFERENCES hms.medications(id),
  administered_by_staff_id uuid REFERENCES hms.staff(id), dose text, administered_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'completed', metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE hms.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  code text, name text NOT NULL, supplier_name text, active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE hms.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  medication_id uuid REFERENCES hms.medications(id), code text NOT NULL, name text NOT NULL,
  item_type text NOT NULL, category text, description text, unit_of_measure text NOT NULL,
  minimum_level numeric NOT NULL DEFAULT 0, maximum_level numeric, reorder_level numeric,
  track_batch boolean NOT NULL DEFAULT false, track_expiry boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
CREATE TABLE hms.inventory_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid NOT NULL REFERENCES hms.facilities(id),
  department_id uuid REFERENCES hms.departments(id), location_id uuid REFERENCES hms.locations(id),
  code text, name text NOT NULL, inventory_location_type text, active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hms.inventory_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_id uuid NOT NULL REFERENCES hms.inventory_items(id),
  batch_number text, lot_number text, expiry_date date, supplier_id uuid REFERENCES hms.suppliers(id),
  received_at timestamptz NOT NULL DEFAULT now(), unit_cost numeric, metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE hms.stock_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_id uuid NOT NULL REFERENCES hms.inventory_items(id),
  inventory_location_id uuid NOT NULL REFERENCES hms.inventory_locations(id), batch_id uuid REFERENCES hms.inventory_batches(id),
  quantity_on_hand numeric NOT NULL DEFAULT 0, quantity_reserved numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_balances_item_id_inventory_location_id_batch_id_key UNIQUE (item_id, inventory_location_id, batch_id)
);
CREATE TABLE hms.stock_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_id uuid NOT NULL REFERENCES hms.inventory_items(id),
  batch_id uuid REFERENCES hms.inventory_batches(id), from_location_id uuid REFERENCES hms.inventory_locations(id),
  to_location_id uuid REFERENCES hms.inventory_locations(id), transaction_type text NOT NULL,
  quantity numeric NOT NULL, reference_type text, reference_id uuid, reason text,
  performed_by_user_id uuid REFERENCES hms.app_users(id), performed_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE hms.stock_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), requesting_department_id uuid NOT NULL REFERENCES hms.departments(id),
  from_inventory_location_id uuid REFERENCES hms.inventory_locations(id), requested_by_staff_id uuid REFERENCES hms.staff(id),
  approved_by_staff_id uuid REFERENCES hms.staff(id), status text NOT NULL DEFAULT 'DRAFT',
  priority text NOT NULL DEFAULT 'NORMAL', notes text, requested_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz, approved_at timestamptz, fulfilled_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE hms.stock_requisition_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), requisition_id uuid NOT NULL REFERENCES hms.stock_requisitions(id),
  item_id uuid NOT NULL REFERENCES hms.inventory_items(id), quantity_requested numeric NOT NULL,
  quantity_approved numeric, quantity_issued numeric NOT NULL DEFAULT 0, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (requisition_id, item_id)
);

-- Synthetic application identities and domain rows. auth_user_id values are
-- random test UUIDs and are deliberately not copied from Supabase Auth.
INSERT INTO hms.departments(id,facility_id,code,name,active) VALUES
 ('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','CLIN-A','Synthetic Clinical A',true),
 ('a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','LAB-B','Synthetic Laboratory B',true);
UPDATE hms.organizations SET name='Hargeisa Group Hospital' WHERE id='a0000000-0000-4000-8000-000000000001';
UPDATE hms.facilities SET code='SYN-A',active=true WHERE id='a1000000-0000-4000-8000-000000000001';
UPDATE hms.facilities SET code='SYN-B',active=true WHERE id='a1000000-0000-4000-8000-000000000002';
UPDATE hms.departments SET code='LAB-A',active=true WHERE id='a1000000-0000-4000-8000-000000000001';
UPDATE hms.departments SET code='LAB-B',active=true WHERE id='a1000000-0000-4000-8000-000000000002';
UPDATE hms.encounters SET department_id='a1000000-0000-4000-8000-000000000002',attending_staff_id='a6000000-0000-4000-8000-000000000002'
WHERE id='a3000000-0000-4000-8000-000000000002';
UPDATE hms.service_requests SET requested_by_staff_id='a6000000-0000-4000-8000-000000000002',
  requested_department_id='a1000000-0000-4000-8000-000000000002',service_name='Synthetic legacy laboratory request'
WHERE facility_id='a1000000-0000-4000-8000-000000000002';
INSERT INTO hms.roles(id,organization_id,code,name,description) VALUES
 ('a7100000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','admin','Administrator','Synthetic test administrator'),
 ('a7100000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','doctor','Doctor','Synthetic test doctor'),
 ('a7100000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','nurse','Nurse','Synthetic test nurse'),
 ('a7100000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000002','lab_technician','Laboratory staff','Synthetic test laboratory staff'),
 ('a7100000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000002','lab_verifier','Laboratory verifier','Synthetic test laboratory verifier'),
 ('a7100000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-000000000002','unauthorized','Unauthorized user','Synthetic test unauthorized user'),
 ('a7100000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000001','senior_doctor','Senior Doctor','Synthetic test representation of the documented hospital role');
INSERT INTO hms.app_users(id,auth_user_id,username,email) VALUES
 ('a4100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000001','synthetic_admin_a','admin-a@example.invalid'),
 ('a4100000-0000-4000-8000-000000000002','a5100000-0000-4000-8000-000000000002','synthetic_doctor_a','doctor-a@example.invalid'),
 ('a4100000-0000-4000-8000-000000000003','a5100000-0000-4000-8000-000000000003','synthetic_nurse_a','nurse-a@example.invalid'),
 ('a4100000-0000-4000-8000-000000000004','a5100000-0000-4000-8000-000000000004','synthetic_lab_b','lab-b@example.invalid'),
 ('a4100000-0000-4000-8000-000000000005','a5100000-0000-4000-8000-000000000005','synthetic_verifier_b','verifier-b@example.invalid'),
 ('a4100000-0000-4000-8000-000000000006','a5100000-0000-4000-8000-000000000006','synthetic_unauthorized_b','unauthorized-b@example.invalid'),
 ('a4100000-0000-4000-8000-000000000007','a5100000-0000-4000-8000-000000000007','synthetic_senior_doctor_a','senior-doctor-a@example.invalid');
INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,display_name,job_title) VALUES
 ('a6100000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001','Synthetic','Admin','Synthetic Admin','Administrator'),
 ('a6100000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000002','Synthetic','Doctor','Synthetic Doctor','Doctor'),
 ('a6100000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000003','Synthetic','Nurse','Synthetic Nurse','Nurse'),
 ('a6100000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000004','Synthetic','Lab','Synthetic Lab Staff','Laboratory Technician'),
 ('a6100000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000005','Synthetic','Verifier','Synthetic Verifier','Laboratory Verifier'),
 ('a6100000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000006','Synthetic','User','Synthetic Unauthorized','Staff'),
 ('a6100000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000007','Synthetic','Senior Doctor','Synthetic Senior Doctor','Senior Doctor');
INSERT INTO hms.user_roles(id,user_id,role_id) VALUES
 ('a8100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000001'),
 ('a8100000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000002'),
 ('a8100000-0000-4000-8000-000000000003','a4100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000003'),
 ('a8100000-0000-4000-8000-000000000004','a4100000-0000-4000-8000-000000000004','a7100000-0000-4000-8000-000000000004'),
 ('a8100000-0000-4000-8000-000000000005','a4100000-0000-4000-8000-000000000005','a7100000-0000-4000-8000-000000000005'),
 ('a8100000-0000-4000-8000-000000000006','a4100000-0000-4000-8000-000000000006','a7100000-0000-4000-8000-000000000006'),
 ('a8100000-0000-4000-8000-000000000007','a4100000-0000-4000-8000-000000000007','a7100000-0000-4000-8000-000000000007');
INSERT INTO hms.permissions(id,code,name,module,description) VALUES
 ('a9000000-0000-4000-8000-000000000002','lab_test_catalog.read','Read Laboratory test catalog','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000003','lab_test_catalog.create','Create Laboratory catalog tests','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000004','lab_test_catalog.update','Update Laboratory catalog tests','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000005','lab_test_catalog.delete','Delete Laboratory catalog tests','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000006','lab_orders.read','Read Laboratory orders','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000007','lab_orders.create','Create Laboratory orders','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000008','lab_orders.update','Update Laboratory orders','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000009','lab_orders.cancel','Cancel Laboratory orders','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000010','specimens.read','Read Laboratory specimens','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000011','specimens.create','Create Laboratory specimens','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000012','specimens.update','Update Laboratory specimens','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000013','lab_results.read','Read Laboratory results','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000014','lab_results.create','Create Laboratory results','laboratory','Synthetic base permission from source declarations.'),
 ('a9000000-0000-4000-8000-000000000015','lab_results.update','Update Laboratory results','laboratory','Synthetic base permission from source declarations.');
INSERT INTO hms.role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM hms.roles r JOIN hms.permissions p ON p.code=ANY(ARRAY[
  'lab_test_catalog.read','lab_test_catalog.create','lab_test_catalog.update','lab_test_catalog.delete',
  'lab_orders.read','lab_orders.create','lab_orders.update','lab_orders.cancel',
  'specimens.read','specimens.create','specimens.update','lab_results.read','lab_results.create','lab_results.update'
]::text[])
WHERE r.id='a7100000-0000-4000-8000-000000000001'
ON CONFLICT DO NOTHING;
INSERT INTO hms.role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM hms.roles r JOIN hms.permissions p ON p.code=ANY(ARRAY[
  'lab_test_catalog.read','lab_orders.read','lab_orders.create','lab_orders.update',
  'specimens.read','specimens.create','specimens.update','lab_results.read','lab_results.create','lab_results.update'
]::text[])
WHERE r.id='a7100000-0000-4000-8000-000000000004'
ON CONFLICT DO NOTHING;
INSERT INTO hms.role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM hms.roles r JOIN hms.permissions p ON p.code=ANY(ARRAY[
  'lab_test_catalog.read','lab_orders.read','specimens.read','lab_results.read','lab_results.update'
]::text[])
WHERE r.id='a7100000-0000-4000-8000-000000000005'
ON CONFLICT DO NOTHING;
INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type) VALUES
 ('a1100000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','LAB-ROOM-A','Synthetic Laboratory A','laboratory'),
 ('a1100000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','LAB-ROOM-B','Synthetic Laboratory B','laboratory');
INSERT INTO hms.appointments(facility_id,patient_id,department_id,provider_staff_id,location_id,appointment_type,reason,scheduled_start,scheduled_end,created_by) VALUES
 ('a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000001','consultation','Synthetic baseline appointment',now()+interval '1 day',now()+interval '1 day 30 minutes','a4100000-0000-4000-8000-000000000002'),
 ('a1000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','a6000000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000002','consultation','Synthetic baseline appointment',now()+interval '2 days',now()+interval '2 days 30 minutes','a4000000-0000-4000-8000-000000000002');
INSERT INTO hms.provider_schedules(facility_id,staff_id,department_id,location_id,weekday,starts_at,ends_at) VALUES
 ('a1000000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001',1,'08:00','12:00');
INSERT INTO hms.clinical_notes(patient_id,encounter_id,author_staff_id,note_type,title,body,status) VALUES
 ('a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000002','progress','Synthetic note','Synthetic clinical note for schema regression.','signed');
INSERT INTO hms.number_sequences(organization_id,facility_id,sequence_key,prefix,next_value,padding) VALUES
 ('a0000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','admission','ADM-',2,6);
INSERT INTO hms.admissions(encounter_id,patient_id,admission_number,admitted_by_staff_id,admission_type,admitted_at,status) VALUES
 ('a3000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','ADM-SYN-000001','a6100000-0000-4000-8000-000000000002','inpatient',now()-interval '1 day','admitted');
INSERT INTO hms.discharges(admission_id,patient_id,encounter_id,discharged_by_staff_id,discharged_at,disposition,summary) VALUES
 ((SELECT id FROM hms.admissions WHERE admission_number='ADM-SYN-000001'),'a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000002',now()-interval '1 hour','home','Synthetic discharge baseline');

INSERT INTO hms.medications(organization_id,code,generic_name,brand_name,dosage_form,strength,route) VALUES
 ('a0000000-0000-4000-8000-000000000001','MED-SYN-A','Synthetic acetaminophen','Test brand A','tablet','500 mg','oral'),
 ('a0000000-0000-4000-8000-000000000002','MED-SYN-B','Synthetic saline','Test brand B','solution','0.9%','intravenous');
INSERT INTO hms.medication_requests(patient_id,encounter_id,medication_id,prescription_number,requested_by_staff_id,dosage_instruction,quantity) VALUES
 ('a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001',(SELECT id FROM hms.medications WHERE code='MED-SYN-A'),'RX-SYN-A','a6100000-0000-4000-8000-000000000002','1 tablet synthetic test dose',10);
INSERT INTO hms.medication_dispenses(medication_request_id,patient_id,medication_id,dispensed_by_staff_id,quantity) SELECT id,patient_id,medication_id,'a6100000-0000-4000-8000-000000000001',10 FROM hms.medication_requests WHERE prescription_number='RX-SYN-A';
INSERT INTO hms.medication_administrations(medication_request_id,patient_id,medication_id,administered_by_staff_id,dose) SELECT id,patient_id,medication_id,'a6100000-0000-4000-8000-000000000003','1 tablet' FROM hms.medication_requests WHERE prescription_number='RX-SYN-A';

INSERT INTO hms.suppliers(organization_id,code,name) VALUES
 ('a0000000-0000-4000-8000-000000000001','SUP-SYN-A','Synthetic Supplier A'),
 ('a0000000-0000-4000-8000-000000000002','SUP-SYN-B','Synthetic Supplier B');
INSERT INTO hms.inventory_items(organization_id,medication_id,code,name,item_type,category,unit_of_measure,minimum_level,track_batch,track_expiry) VALUES
 ('a0000000-0000-4000-8000-000000000001',(SELECT id FROM hms.medications WHERE code='MED-SYN-A'),'INV-SYN-A','Synthetic acetaminophen tablets','MEDICATION','Synthetic medication','tablet',10,true,true),
 ('a0000000-0000-4000-8000-000000000002',(SELECT id FROM hms.medications WHERE code='MED-SYN-B'),'INV-SYN-B','Synthetic saline supply','MEDICAL_SUPPLY','Synthetic supply','bottle',5,true,true);
INSERT INTO hms.inventory_locations(facility_id,department_id,location_id,code,name,inventory_location_type) VALUES
 ('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','STORE-A','Synthetic Store A','STORE'),
 ('a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000002','STORE-B','Synthetic Store B','STORE');
INSERT INTO hms.inventory_batches(item_id,batch_number,lot_number,expiry_date,supplier_id,unit_cost)
SELECT i.id,'BATCH-'||i.code,'LOT-'||i.code,current_date+interval '180 days',s.id,1.25
FROM hms.inventory_items i JOIN hms.suppliers s ON s.organization_id=i.organization_id;
INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
SELECT i.id,il.id,b.id,100,5 FROM hms.inventory_items i JOIN hms.inventory_locations il ON il.facility_id=
  CASE WHEN i.organization_id='a0000000-0000-4000-8000-000000000001' THEN 'a1000000-0000-4000-8000-000000000001'::uuid ELSE 'a1000000-0000-4000-8000-000000000002'::uuid END
JOIN hms.inventory_batches b ON b.item_id=i.id;
INSERT INTO hms.stock_transactions(item_id,batch_id,to_location_id,transaction_type,quantity,reason,performed_by_user_id)
SELECT i.id,b.id,il.id,'RECEIVE',100,'Synthetic opening receipt',u.id
FROM hms.inventory_items i JOIN hms.inventory_batches b ON b.item_id=i.id
JOIN hms.inventory_locations il ON il.facility_id=CASE WHEN i.organization_id='a0000000-0000-4000-8000-000000000001' THEN 'a1000000-0000-4000-8000-000000000001'::uuid ELSE 'a1000000-0000-4000-8000-000000000002'::uuid END
JOIN LATERAL (SELECT s.user_id FROM hms.staff s WHERE s.organization_id=i.organization_id ORDER BY s.id LIMIT 1) actor ON true
JOIN hms.app_users u ON u.id=actor.user_id;
INSERT INTO hms.stock_requisitions(requesting_department_id,from_inventory_location_id,requested_by_staff_id,status,priority,notes)
VALUES ('a1000000-0000-4000-8000-000000000001',(SELECT id FROM hms.inventory_locations WHERE code='STORE-A'),'a6100000-0000-4000-8000-000000000003','DRAFT','NORMAL','Synthetic baseline requisition');
INSERT INTO hms.stock_requisition_items(requisition_id,item_id,quantity_requested)
SELECT r.id,i.id,2 FROM hms.stock_requisitions r JOIN hms.inventory_items i ON i.organization_id='a0000000-0000-4000-8000-000000000001';

INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,category,specimen_type,unit,reference_range_text,active)
VALUES ('ab000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','CBC-A-SYN','Synthetic CBC A','Hematology','Whole blood','panel','Synthetic ranges',true);
INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type,request_number,service_name,requested_by_staff_id,requested_department_id)
VALUES ('ac000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','laboratory','SR-SYN-A-003','Synthetic baseline CBC A','a6100000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001');
INSERT INTO hms.lab_orders(id,service_request_id,patient_id,encounter_id,test_id,status,ordered_at,specimen_required,instructions)
VALUES ('b1000000-0000-4000-8000-000000000003','ac000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','ab000000-0000-4000-8000-000000000004','submitted',now()-interval '3 hours',true,'Synthetic legacy order for organization A.');
INSERT INTO hms.specimens(id,patient_id,encounter_id,lab_order_id,accession_number,specimen_type,collected_by_staff_id,collected_at,status)
VALUES ('b2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000003','TEST-A-ACC-003','Whole blood','a6100000-0000-4000-8000-000000000002',now()-interval '2 hours','collected');
INSERT INTO hms.lab_results(id,lab_order_id,specimen_id,patient_id,encounter_id,result_status,result_text,conclusion,performed_by_staff_id,resulted_at,critical_result)
VALUES ('b3000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000003','b2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','preliminary','Synthetic A result','Synthetic', 'a6100000-0000-4000-8000-000000000002',now()-interval '1 hour',false);
INSERT INTO hms.lab_result_items(id,lab_result_id,analyte_code,analyte_name,value_numeric,unit,reference_text,sort_order)
VALUES ('b4000000-0000-4000-8000-000000000006','b3000000-0000-4000-8000-000000000003','HGB','Synthetic hemoglobin',12.4,'g/dL','Synthetic',0);

INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,encounter_id,action,entity_type,entity_id,new_values)
VALUES ('a0000000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000002',
 'a2000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','synthetic.baseline.created','patient',
 'a2000000-0000-4000-8000-000000000001','{"fixture":"synthetic"}'::jsonb);
