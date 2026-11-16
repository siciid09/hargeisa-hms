-- Separate organization-scoped Billing permission catalog and least-privilege
-- role mappings. Only Hargeisa roles change; user-role assignments do not.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE billing_role_permissions_before ON COMMIT DROP AS
SELECT r.id AS role_id,
       md5(coalesce(string_agg(p.code, ',' ORDER BY p.code), '')) AS permission_fingerprint
FROM hms.roles r
LEFT JOIN hms.role_permissions rp ON rp.role_id = r.id
LEFT JOIN hms.permissions p ON p.id = rp.permission_id
GROUP BY r.id;

CREATE TEMP TABLE billing_user_roles_before ON COMMIT DROP AS
SELECT md5(coalesce(string_agg(
  concat_ws(':', ur.id::text, ur.user_id::text, ur.role_id::text,
            coalesce(ur.facility_id::text,''), coalesce(ur.department_id::text,''),
            ur.active::text, coalesce(ur.starts_at::text,''), coalesce(ur.ends_at::text,'')),
  '|' ORDER BY ur.id
), '')) AS fingerprint
FROM hms.user_roles ur;

CREATE TEMP TABLE billing_permission_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL
) ON COMMIT DROP;
INSERT INTO billing_permission_catalog VALUES
  ('billing.read','Read Billing workspace','View billing dashboard and tenant-scoped financial summaries.'),
  ('billing.create','Create Billing records','Create permitted draft billing records.'),
  ('billing.update','Update Billing drafts','Update permitted non-final billing configuration and drafts.'),
  ('billing.services.read','Read billing services','View the organization charge catalog.'),
  ('billing.services.create','Create billing services','Add a service to the organization charge catalog.'),
  ('billing.services.update','Update billing services','Update service description and active state.'),
  ('billing.pricing.read','Read service pricing','Read effective-dated organization service pricing.'),
  ('billing.pricing.create','Create service pricing','Create a future or current effective-dated price list.'),
  ('billing.pricing.update','End-date service pricing','End-date an effective price list without changing historical prices.'),
  ('billing.charges.read','Read charges','Read organization-scoped patient charges.'),
  ('billing.charges.create','Create charges','Create charges from approved services and source events.'),
  ('billing.charges.reverse','Reverse charges','Reverse an unbilled charge with a reason.'),
  ('billing.accounts.read','Read patient accounts','Read organization-scoped patient billing accounts and history.'),
  ('billing.accounts.create','Create patient accounts','Create one financial account for a patient in the organization.'),
  ('billing.accounts.update','Update patient accounts','Place an account on hold or close it with audit history.'),
  ('billing.invoices.read','Read invoices','Read invoice headers and immutable issued line items.'),
  ('billing.invoices.create','Create invoice drafts','Create draft invoices from unbilled organization charges.'),
  ('billing.invoices.issue','Issue invoices','Issue a validated draft invoice.'),
  ('billing.invoices.cancel','Cancel invoice drafts','Cancel a draft invoice and release its charges.'),
  ('billing.invoices.void','Void unpaid invoices','Void an issued invoice only when no payment is allocated.'),
  ('billing.invoices.correct','Correct unpaid invoices','Void and recreate an unpaid issued invoice while retaining history.'),
  ('billing.payments.read','Read payments','Read organization-scoped payments and receipts.'),
  ('billing.payments.create','Receive payments','Record an immutable payment receipt.'),
  ('billing.payments.allocate','Allocate payments','Allocate received payments to same-organization invoices.'),
  ('billing.payments.reverse','Reverse unallocated payments','Reverse a payment only when it has no allocations.'),
  ('billing.refunds.read','Read refunds','Read refund requests and outcomes.'),
  ('billing.refunds.create','Request refunds','Request a reasoned refund for an organization payment.'),
  ('billing.refunds.approve','Approve refunds','Approve or reject requested refunds.'),
  ('billing.refunds.process','Process refunds','Process an approved refund.'),
  ('billing.discounts.read','Read discounts','Read invoice discount requests and decisions.'),
  ('billing.discounts.create','Request discounts','Request an amount or percentage discount with a reason.'),
  ('billing.discounts.approve','Approve discounts','Approve or reject invoice discounts.'),
  ('billing.reports.read','Read Billing reports','View organization-scoped Billing aggregates and reports.');

CREATE TEMP TABLE billing_role_grants (
  role_code text NOT NULL,
  permission_code text NOT NULL REFERENCES billing_permission_catalog(code),
  PRIMARY KEY (role_code, permission_code)
) ON COMMIT DROP;

INSERT INTO billing_role_grants
SELECT 'billing-officer', code FROM billing_permission_catalog
WHERE code IN (
  'billing.read','billing.create','billing.update',
  'billing.services.read','billing.services.create','billing.services.update',
  'billing.pricing.read','billing.pricing.create','billing.pricing.update',
  'billing.charges.read','billing.charges.create','billing.charges.reverse',
  'billing.accounts.read','billing.accounts.create','billing.accounts.update',
  'billing.invoices.read','billing.invoices.create','billing.invoices.issue','billing.invoices.cancel','billing.invoices.void','billing.invoices.correct',
  'billing.discounts.read','billing.discounts.create','billing.reports.read'
);
INSERT INTO billing_role_grants VALUES
  ('cashier','billing.read'),('cashier','billing.accounts.read'),('cashier','billing.invoices.read'),
  ('cashier','billing.payments.read'),('cashier','billing.payments.create'),('cashier','billing.payments.allocate'),
  ('cashier','billing.refunds.read'),('cashier','billing.refunds.create'),('cashier','billing.reports.read');
INSERT INTO billing_role_grants
SELECT 'finance-manager', code FROM billing_permission_catalog
WHERE code IN (
  'billing.read','billing.create','billing.update','billing.services.read',
  'billing.pricing.read','billing.pricing.create','billing.pricing.update',
  'billing.charges.read','billing.charges.create','billing.charges.reverse',
  'billing.accounts.read','billing.accounts.update',
  'billing.invoices.read','billing.invoices.create','billing.invoices.issue','billing.invoices.cancel','billing.invoices.void','billing.invoices.correct',
  'billing.payments.read','billing.payments.reverse',
  'billing.refunds.read','billing.refunds.approve','billing.refunds.process',
  'billing.discounts.read','billing.discounts.approve','billing.reports.read'
);

DO $$
DECLARE
  hgh_id uuid;
  admin_role uuid;
  expected_orgs integer;
  inserted_count integer;
  expected_role_count integer;
BEGIN
  SELECT count(*) INTO expected_orgs FROM hms.organizations
  WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B');
  IF expected_orgs <> 3 OR (SELECT count(*) FROM hms.organizations) <> 3 THEN
    RAISE EXCEPTION 'Billing RBAC stopped: organization inventory changed';
  END IF;
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.permissions p
    JOIN billing_permission_catalog b ON b.code=p.code
    WHERE p.name<>b.name OR p.module<>'billing' OR coalesce(p.description,'')<>b.description
  ) THEN
    RAISE EXCEPTION 'Billing RBAC stopped: a permission code conflicts with existing metadata';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.permissions p
    WHERE p.code LIKE 'billing.%'
      AND NOT EXISTS (SELECT 1 FROM billing_permission_catalog b WHERE b.code=p.code)
  ) THEN
    RAISE EXCEPTION 'Billing RBAC stopped: unreviewed billing permission codes already exist';
  END IF;

  SELECT count(*) INTO expected_role_count FROM hms.roles
  WHERE organization_id=hgh_id AND name='Administrator' AND code='admin' AND active AND NOT is_system_role;
  IF expected_role_count <> 1 THEN
    RAISE EXCEPTION 'Billing RBAC stopped: expected one active Hargeisa Administrator role';
  END IF;
  SELECT id INTO admin_role FROM hms.roles
  WHERE organization_id=hgh_id AND name='Administrator' AND code='admin' AND active AND NOT is_system_role;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('billing-officer','Billing Officer'),
      ('cashier','Cashier'),
      ('finance-manager','Finance Manager')
    ) expected(code,name)
    JOIN hms.roles r ON r.organization_id=hgh_id
      AND (r.code=expected.code OR lower(r.name)=lower(expected.name))
    WHERE r.code<>expected.code OR r.name<>expected.name OR NOT r.active OR r.is_system_role
  ) THEN
    RAISE EXCEPTION 'Billing RBAC stopped: a conflicting Billing role exists';
  END IF;

  INSERT INTO hms.permissions (code,name,module,description)
  SELECT code,name,'billing',description FROM billing_permission_catalog
  ON CONFLICT (code) DO NOTHING;
  SELECT count(*) INTO inserted_count FROM hms.permissions p
  JOIN billing_permission_catalog b USING (code)
  WHERE p.name=b.name AND p.module='billing' AND p.description=b.description;
  IF inserted_count <> (SELECT count(*) FROM billing_permission_catalog) THEN
    RAISE EXCEPTION 'Billing RBAC stopped: permission catalog did not reconcile exactly';
  END IF;

  INSERT INTO hms.roles (organization_id,code,name,description,is_system_role,active)
  VALUES
    (hgh_id,'billing-officer','Billing Officer','Organization-scoped Billing charge, pricing and invoice operator.',false,true),
    (hgh_id,'cashier','Cashier','Organization-scoped payment intake and allocation role.',false,true),
    (hgh_id,'finance-manager','Finance Manager','Organization-scoped financial approvals and oversight role.',false,true)
  ON CONFLICT (organization_id,code) DO NOTHING;

  IF (SELECT count(*) FROM hms.roles WHERE organization_id=hgh_id AND active AND NOT is_system_role AND
      (code,name) IN (('billing-officer','Billing Officer'),('cashier','Cashier'),('finance-manager','Finance Manager'))) <> 3 THEN
    RAISE EXCEPTION 'Billing RBAC stopped: Billing roles did not reconcile';
  END IF;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT admin_role,p.id FROM hms.permissions p
  JOIN billing_permission_catalog b ON b.code=p.code
  ON CONFLICT (role_id,permission_id) DO NOTHING;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT r.id,p.id FROM hms.roles r
  JOIN billing_role_grants g ON g.role_code=r.code
  JOIN hms.permissions p ON p.code=g.permission_code
  WHERE r.organization_id=hgh_id AND r.active AND NOT r.is_system_role
  ON CONFLICT (role_id,permission_id) DO NOTHING;

  IF (SELECT count(*) FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=admin_role AND p.module='billing') <> (SELECT count(*) FROM billing_permission_catalog) THEN
    RAISE EXCEPTION 'Billing RBAC postflight failed: Administrator does not have every Billing permission';
  END IF;
  IF EXISTS (
    SELECT 1 FROM billing_role_grants g
    JOIN hms.roles r ON r.organization_id=hgh_id AND r.code=g.role_code
    JOIN hms.permissions p ON p.code=g.permission_code
    LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id AND rp.permission_id=p.id
    WHERE rp.role_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Billing RBAC postflight failed: an approved finance-role grant is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.roles r
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions p ON p.id=rp.permission_id AND p.module='billing'
    WHERE r.id NOT IN (
      admin_role,
      (SELECT id FROM hms.roles WHERE organization_id=hgh_id AND code='billing-officer'),
      (SELECT id FROM hms.roles WHERE organization_id=hgh_id AND code='cashier'),
      (SELECT id FROM hms.roles WHERE organization_id=hgh_id AND code='finance-manager')
    )
  ) THEN
    RAISE EXCEPTION 'Billing RBAC postflight failed: Billing permission was assigned to an unrelated role';
  END IF;

  IF EXISTS (
    SELECT 1 FROM billing_role_permissions_before b
    JOIN hms.roles r ON r.id=b.role_id
    LEFT JOIN LATERAL (
      SELECT md5(coalesce(string_agg(p.code,',' ORDER BY p.code),'')) permission_fingerprint
      FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=r.id
    ) after_state ON true
    WHERE r.id<>admin_role AND b.permission_fingerprint<>after_state.permission_fingerprint
  ) THEN
    RAISE EXCEPTION 'Billing RBAC postflight failed: an unrelated role-permission fingerprint changed';
  END IF;
  IF (SELECT fingerprint FROM billing_user_roles_before)
     <> (SELECT md5(coalesce(string_agg(
       concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,
                 coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),
                 ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),
       '|' ORDER BY ur.id),'')) FROM hms.user_roles ur) THEN
    RAISE EXCEPTION 'Billing RBAC postflight failed: a user-role assignment changed';
  END IF;
END;
$$;

COMMIT;
