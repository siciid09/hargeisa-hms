-- Disposable-only proposal for the six Laboratory workflow permissions.
-- The permission catalog is global; grants attach to organization-specific
-- role IDs, so each grant is constrained by organization_id and role code.
-- This file is a test fixture, not a production migration.
WITH proposed(organization_id, role_code, permission_code) AS (VALUES
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'senior_doctor', 'lab_orders.submit'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'lab_technician', 'specimens.process'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'lab_technician', 'specimens.reject'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'lab_verifier', 'lab_results.verify'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'lab_verifier', 'lab_results.correct'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'lab_verifier', 'lab_results.critical_notify')
)
INSERT INTO hms.role_permissions(role_id, permission_id)
SELECT r.id, p.id
FROM proposed x
JOIN hms.roles r ON r.organization_id=x.organization_id AND r.code=x.role_code AND r.active
JOIN hms.permissions p ON p.code=x.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;
