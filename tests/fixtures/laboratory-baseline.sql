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
