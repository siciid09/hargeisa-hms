-- Expenses permissions are catalog-wide; assignments are Hargeisa-only.
-- Existing roles and user-role assignments are retained without modification.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE expenses_role_permissions_before ON COMMIT DROP AS
SELECT r.id AS role_id,p.code AS permission_code
FROM hms.roles r
JOIN hms.role_permissions rp ON rp.role_id=r.id
JOIN hms.permissions p ON p.id=rp.permission_id;

CREATE TEMP TABLE expenses_user_roles_before ON COMMIT DROP AS
SELECT md5(coalesce(string_agg(
  concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,
            coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),
            ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),
  '|' ORDER BY ur.id
),'')) AS fingerprint
FROM hms.user_roles ur;

CREATE TEMP TABLE expenses_permission_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL
) ON COMMIT DROP;
INSERT INTO expenses_permission_catalog VALUES
  ('expenses.read','Read Expenses','View organization-scoped operating expenses and their history.'),
  ('expenses.create','Create Expenses','Create organization-scoped Expense drafts.'),
  ('expenses.update','Update Expense drafts','Edit Expense details only while they remain drafts.'),
  ('expenses.submit','Submit Expenses','Submit an Expense draft for review.'),
  ('expenses.approve','Approve Expenses','Approve a submitted Expense when the approver is not its creator.'),
  ('expenses.approve_self','Approve own Expenses','Allow an Administrator to approve an Expense they created.'),
  ('expenses.reject','Reject Expenses','Reject a submitted Expense with a reason.'),
  ('expenses.cancel','Cancel Expenses','Cancel a draft or submitted Expense with a reason.'),
  ('expenses.pay','Record Expense disbursement','Mark an approved Expense as paid with disbursement method and actor.'),
  ('expenses.correct','Correct Expenses','Void an approved or paid Expense and create a linked correction draft.'),
  ('expenses.void','Void Expenses','Void an approved or paid Expense with a reason.'),
  ('expenses.reports.read','Read Expense reports','View organization-scoped Expense totals and status reports.');

CREATE TEMP TABLE expenses_role_grants (
  role_code text NOT NULL,
  permission_code text NOT NULL REFERENCES expenses_permission_catalog(code),
  PRIMARY KEY (role_code,permission_code)
) ON COMMIT DROP;

INSERT INTO expenses_role_grants
SELECT 'finance-manager',code FROM expenses_permission_catalog
WHERE code IN (
  'expenses.read','expenses.create','expenses.update','expenses.submit',
  'expenses.approve','expenses.reject','expenses.cancel','expenses.pay',
  'expenses.correct','expenses.void','expenses.reports.read'
);
INSERT INTO expenses_role_grants VALUES
  ('billing-officer','expenses.read'),
  ('billing-officer','expenses.create'),
  ('billing-officer','expenses.update'),
  ('billing-officer','expenses.submit'),
  ('billing-officer','expenses.cancel'),
  ('cashier','expenses.read');

DO $$
DECLARE
  hgh_id uuid;
  admin_id uuid;
  finance_id uuid;
  officer_id uuid;
  cashier_id uuid;
  expected_orgs integer;
  expected_permissions integer;
BEGIN
  SELECT count(*) INTO expected_orgs FROM hms.organizations
  WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B');
  IF expected_orgs<>3 OR (SELECT count(*) FROM hms.organizations)<>3 THEN
    RAISE EXCEPTION 'Expenses RBAC stopped: organization inventory changed';
  END IF;
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.permissions p
    LEFT JOIN expenses_permission_catalog c ON c.code=p.code
    WHERE p.code LIKE 'expenses.%'
      AND (c.code IS NULL OR p.module<>'expenses' OR p.name<>c.name OR coalesce(p.description,'')<>c.description)
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC stopped: Expense permission metadata conflicts with reviewed catalog';
  END IF;
  SELECT count(*) INTO expected_permissions
  FROM hms.permissions p JOIN expenses_permission_catalog c USING (code);
  IF expected_permissions<>0 AND EXISTS (
    SELECT 1 FROM hms.permissions p JOIN expenses_permission_catalog c USING (code)
    WHERE p.module<>'expenses' OR p.name<>c.name OR coalesce(p.description,'')<>c.description
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC stopped: a permission code conflicts with existing metadata';
  END IF;

  IF (SELECT count(*) FROM hms.roles
      WHERE organization_id=hgh_id AND active AND NOT is_system_role
        AND (code,name) IN (
          ('admin','Administrator'),
          ('finance-manager','Finance Manager'),
          ('billing-officer','Billing Officer'),
          ('cashier','Cashier')
        ))<>4 THEN
    RAISE EXCEPTION 'Expenses RBAC stopped: expected existing active Hargeisa finance roles were not found';
  END IF;
  SELECT id INTO admin_id FROM hms.roles
    WHERE organization_id=hgh_id AND code='admin' AND name='Administrator' AND active AND NOT is_system_role;
  SELECT id INTO finance_id FROM hms.roles
    WHERE organization_id=hgh_id AND code='finance-manager' AND name='Finance Manager' AND active AND NOT is_system_role;
  SELECT id INTO officer_id FROM hms.roles
    WHERE organization_id=hgh_id AND code='billing-officer' AND name='Billing Officer' AND active AND NOT is_system_role;
  SELECT id INTO cashier_id FROM hms.roles
    WHERE organization_id=hgh_id AND code='cashier' AND name='Cashier' AND active AND NOT is_system_role;

  INSERT INTO hms.permissions (code,name,module,description)
  SELECT code,name,'expenses',description FROM expenses_permission_catalog
  ON CONFLICT (code) DO NOTHING;
  IF (SELECT count(*) FROM hms.permissions p
      JOIN expenses_permission_catalog c ON c.code=p.code
      WHERE p.module='expenses' AND p.name=c.name AND p.description=c.description)<>12 THEN
    RAISE EXCEPTION 'Expenses RBAC stopped: permission catalog did not reconcile exactly';
  END IF;

  -- Administrator receives the complete controlled Expenses capability set.
  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT admin_id,p.id FROM hms.permissions p
  JOIN expenses_permission_catalog c ON c.code=p.code
  ON CONFLICT (role_id,permission_id) DO NOTHING;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT r.id,p.id
  FROM hms.roles r
  JOIN expenses_role_grants g ON g.role_code=r.code
  JOIN hms.permissions p ON p.code=g.permission_code
  WHERE r.id IN (finance_id,officer_id,cashier_id)
  ON CONFLICT (role_id,permission_id) DO NOTHING;

  IF EXISTS (
    SELECT 1 FROM expenses_permission_catalog c
    JOIN hms.permissions p ON p.code=c.code
    LEFT JOIN hms.role_permissions rp ON rp.permission_id=p.id AND rp.role_id=admin_id
    WHERE rp.role_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC postflight failed: Administrator is missing an Expense permission';
  END IF;
  IF EXISTS (
    SELECT 1 FROM expenses_role_grants g
    JOIN hms.permissions p ON p.code=g.permission_code
    JOIN hms.roles r ON r.organization_id=hgh_id AND r.code=g.role_code
    LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id AND rp.permission_id=p.id
    WHERE rp.role_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC postflight failed: an approved finance-role grant is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id=rp.permission_id AND p.module='expenses'
    JOIN hms.roles r ON r.id=rp.role_id
    WHERE r.id NOT IN (admin_id,finance_id,officer_id,cashier_id)
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC postflight failed: an unrelated role received Expense permission';
  END IF;

  -- Existing role grants may only gain the exact reviewed additions.
  IF EXISTS (
    SELECT role_id,permission_code FROM (
      SELECT role_id,permission_code FROM expenses_role_permissions_before
      UNION
      SELECT admin_id,code FROM expenses_permission_catalog
      UNION
      SELECT r.id,g.permission_code FROM expenses_role_grants g
      JOIN hms.roles r ON r.organization_id=hgh_id AND r.code=g.role_code
    ) expected
    EXCEPT
    SELECT rp.role_id,p.code FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id=rp.permission_id
  ) OR EXISTS (
    SELECT rp.role_id,p.code FROM hms.role_permissions rp
    JOIN hms.permissions p ON p.id=rp.permission_id
    EXCEPT
    SELECT role_id,permission_code FROM (
      SELECT role_id,permission_code FROM expenses_role_permissions_before
      UNION
      SELECT admin_id,code FROM expenses_permission_catalog
      UNION
      SELECT r.id,g.permission_code FROM expenses_role_grants g
      JOIN hms.roles r ON r.organization_id=hgh_id AND r.code=g.role_code
    ) expected
  ) THEN
    RAISE EXCEPTION 'Expenses RBAC postflight failed: permission delta exceeded the reviewed grants';
  END IF;

  IF (SELECT fingerprint FROM expenses_user_roles_before)
     <> (SELECT md5(coalesce(string_agg(
       concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,
                 coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),
                 ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),
       '|' ORDER BY ur.id),'')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Expenses RBAC postflight failed: user-role assignments changed';
  END IF;
END;
$$;

COMMIT;
