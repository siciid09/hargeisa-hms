-- Disposable-only synthetic account for the Senior Doctor role documented
-- for Hargeisa Group Hospital. It is included in the source replica fixture
-- and is seeded here idempotently for the already-installed test project.
INSERT INTO hms.roles(id,organization_id,code,name,description)
VALUES (
  'a7100000-0000-4000-8000-000000000007',
  'a0000000-0000-4000-8000-000000000001',
  'senior_doctor',
  'Senior Doctor',
  'Synthetic test representation of the documented hospital role'
)
ON CONFLICT (organization_id,code) DO NOTHING;

INSERT INTO hms.app_users(id,auth_user_id,username,email)
VALUES (
  'a4100000-0000-4000-8000-000000000007',
  'a5100000-0000-4000-8000-000000000007',
  'synthetic_senior_doctor_a',
  'senior-doctor-a@example.invalid'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,display_name,job_title)
VALUES (
  'a6100000-0000-4000-8000-000000000007',
  'a0000000-0000-4000-8000-000000000001',
  'a4100000-0000-4000-8000-000000000007',
  'Synthetic',
  'Senior Doctor',
  'Synthetic Senior Doctor',
  'Senior Doctor'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO hms.user_roles(id,user_id,role_id)
VALUES (
  'a8100000-0000-4000-8000-000000000007',
  'a4100000-0000-4000-8000-000000000007',
  'a7100000-0000-4000-8000-000000000007'
)
ON CONFLICT (id) DO NOTHING;
