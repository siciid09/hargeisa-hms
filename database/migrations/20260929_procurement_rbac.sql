BEGIN;

DO $$
DECLARE
  actual_organizations text[];
  actual_role_count integer;
  actual_user_role_count integer;
  actual_user_role_fingerprint text;
BEGIN
  SELECT array_agg(name ORDER BY name) INTO actual_organizations FROM hms.organizations;
  IF actual_organizations IS DISTINCT FROM ARRAY[
    'Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B'
  ]::text[] THEN
    RAISE EXCEPTION 'Procurement RBAC stopped: the verified organization baseline changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.permissions WHERE code LIKE 'purchase_orders.%' OR code LIKE 'goods_receipts.%') THEN
    RAISE EXCEPTION 'Procurement RBAC stopped: unexpected Procurement permission catalog rows already exist.';
  END IF;

  SELECT count(*) INTO actual_role_count
  FROM hms.roles r JOIN hms.organizations o ON o.id=r.organization_id
  WHERE (o.name='Hargeisa Group Hospital' AND r.code IN (
    'admin','billing-officer','cashier','doctor','finance-manager',
    'laboratory-technician','laboratory-verifier','nurse'
  )) OR (o.name='Test Hospital B' AND r.code='b-admin');
  IF actual_role_count<>9 THEN
    RAISE EXCEPTION 'Procurement RBAC stopped: the recorded role catalog changed.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('Hargeisa Group Hospital','admin','6fccb2520139007ed71969b26bfb688f'),
      ('Hargeisa Group Hospital','billing-officer','61a6c07a52595cb1ffc873c5fa9daeb7'),
      ('Hargeisa Group Hospital','cashier','5caecfcc0935af2d2d6161d07130ba58'),
      ('Hargeisa Group Hospital','doctor','e61fdb59bd7e73f3832a3cc2faabd3e8'),
      ('Hargeisa Group Hospital','finance-manager','731ba7fa0ceefa8ce71f5aa5afa9d3d1'),
      ('Hargeisa Group Hospital','laboratory-technician','a4d6aa7fd0639d892daa664cc0c6219d'),
      ('Hargeisa Group Hospital','laboratory-verifier','f8cbf1234a90ce282e438bc60003bcfe'),
      ('Hargeisa Group Hospital','nurse','d5e167cc268b7a91171d1e17ac2ac6b1'),
      ('Test Hospital B','b-admin','e9b91717d35e4f88bedcc91fbcd1bd64')
    ) expected(organization_name,role_code,fingerprint)
    LEFT JOIN hms.organizations o ON o.name=expected.organization_name
    LEFT JOIN hms.roles r ON r.organization_id=o.id AND r.code=expected.role_code
    LEFT JOIN LATERAL (
      SELECT md5(coalesce(string_agg(DISTINCT p.code,',' ORDER BY p.code),'')) fingerprint
      FROM hms.role_permissions rp LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=r.id
    ) actual ON true
    WHERE r.id IS NULL OR actual.fingerprint IS DISTINCT FROM expected.fingerprint
  ) THEN
    RAISE EXCEPTION 'Procurement RBAC stopped: a role-permission fingerprint changed after discovery.';
  END IF;

  SELECT count(*) INTO actual_user_role_count FROM hms.user_roles;
  SELECT md5(coalesce(string_agg(
    md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),
      coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,''))),
    ',' ORDER BY md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),
      coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,'')))
  ),'')) INTO actual_user_role_fingerprint FROM hms.user_roles;
  IF actual_user_role_count<>5 OR actual_user_role_fingerprint<>'b2fc094363c016a983bb62b560997c43' THEN
    RAISE EXCEPTION 'Procurement RBAC stopped: existing user-role assignments changed after discovery.';
  END IF;
END;
$$;

INSERT INTO hms.permissions(code,name,module,description) VALUES
  ('purchase_orders.read','Read Purchase Orders','procurement','View organization Purchase Orders and workflow history.'),
  ('purchase_orders.create','Create Purchase Orders','procurement','Create draft organization Purchase Orders.'),
  ('purchase_orders.update','Update draft Purchase Orders','procurement','Update line items and details while a Purchase Order is draft.'),
  ('purchase_orders.submit','Submit Purchase Orders','procurement','Submit a Purchase Order for approval.'),
  ('purchase_orders.approve','Approve Purchase Orders','procurement','Approve submitted Purchase Orders.'),
  ('purchase_orders.reject','Reject Purchase Orders','procurement','Reject a submitted Purchase Order with a reason.'),
  ('purchase_orders.cancel','Cancel Purchase Orders','procurement','Cancel a Purchase Order before accepted goods are received.'),
  ('goods_receipts.read','Read Goods Receipts','procurement','View organization Goods Receipts.'),
  ('goods_receipts.create','Create Goods Receipts','procurement','Create draft Goods Receipts for approved Purchase Orders.'),
  ('goods_receipts.update','Update draft Goods Receipts','procurement','Update lines and details while a Goods Receipt is draft.'),
  ('goods_receipts.post','Post Goods Receipts','procurement','Atomically post received goods into Inventory.'),
  ('goods_receipts.cancel','Cancel draft Goods Receipts','procurement','Cancel a draft Goods Receipt before any Inventory movement.')
;

DO $$
DECLARE
  expected_count integer;
BEGIN
  SELECT count(*) INTO expected_count FROM hms.permissions
  WHERE code=ANY(ARRAY[
    'purchase_orders.read','purchase_orders.create','purchase_orders.update','purchase_orders.submit',
    'purchase_orders.approve','purchase_orders.reject','purchase_orders.cancel',
    'goods_receipts.read','goods_receipts.create','goods_receipts.update','goods_receipts.post','goods_receipts.cancel'
  ]);
  IF expected_count<>12 THEN RAISE EXCEPTION 'Procurement RBAC did not create exactly 12 permissions.'; END IF;

  -- Explicit role mapping: only the existing Hargeisa Administrator receives
  -- stock-posting authority; Finance Manager may manage PO approval workflow
  -- and read the receipt queue.
  INSERT INTO hms.role_permissions(role_id,permission_id)
  SELECT r.id,p.id FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
  JOIN hms.permissions p ON p.code IN (
    'purchase_orders.read','purchase_orders.create','purchase_orders.update','purchase_orders.submit',
    'purchase_orders.approve','purchase_orders.reject','purchase_orders.cancel',
    'goods_receipts.read','goods_receipts.create','goods_receipts.update','goods_receipts.post','goods_receipts.cancel'
  )
  WHERE r.code='admin'
  ON CONFLICT DO NOTHING;

  INSERT INTO hms.role_permissions(role_id,permission_id)
  SELECT r.id,p.id FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
  JOIN hms.permissions p ON p.code IN (
    'purchase_orders.read','purchase_orders.create','purchase_orders.update','purchase_orders.submit',
    'purchase_orders.approve','purchase_orders.reject','purchase_orders.cancel','goods_receipts.read'
  )
  WHERE r.code='finance-manager'
  ON CONFLICT DO NOTHING;

  IF EXISTS (
    WITH expected(role_code,permission_code) AS (
      VALUES
        ('admin','purchase_orders.read'),('admin','purchase_orders.create'),('admin','purchase_orders.update'),('admin','purchase_orders.submit'),('admin','purchase_orders.approve'),('admin','purchase_orders.reject'),('admin','purchase_orders.cancel'),
        ('admin','goods_receipts.read'),('admin','goods_receipts.create'),('admin','goods_receipts.update'),('admin','goods_receipts.post'),('admin','goods_receipts.cancel'),
        ('finance-manager','purchase_orders.read'),('finance-manager','purchase_orders.create'),('finance-manager','purchase_orders.update'),('finance-manager','purchase_orders.submit'),('finance-manager','purchase_orders.approve'),('finance-manager','purchase_orders.reject'),('finance-manager','purchase_orders.cancel'),('finance-manager','goods_receipts.read')
    ), actual AS (
      SELECT r.code,p.code FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id
      JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
      JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE p.code LIKE 'purchase_orders.%' OR p.code LIKE 'goods_receipts.%'
    )
    SELECT * FROM expected EXCEPT SELECT * FROM actual
  ) OR EXISTS (
    WITH expected(role_code,permission_code) AS (
      VALUES
        ('admin','purchase_orders.read'),('admin','purchase_orders.create'),('admin','purchase_orders.update'),('admin','purchase_orders.submit'),('admin','purchase_orders.approve'),('admin','purchase_orders.reject'),('admin','purchase_orders.cancel'),
        ('admin','goods_receipts.read'),('admin','goods_receipts.create'),('admin','goods_receipts.update'),('admin','goods_receipts.post'),('admin','goods_receipts.cancel'),
        ('finance-manager','purchase_orders.read'),('finance-manager','purchase_orders.create'),('finance-manager','purchase_orders.update'),('finance-manager','purchase_orders.submit'),('finance-manager','purchase_orders.approve'),('finance-manager','purchase_orders.reject'),('finance-manager','purchase_orders.cancel'),('finance-manager','goods_receipts.read')
    ), actual AS (
      SELECT r.code,p.code FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id
      JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
      JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE p.code LIKE 'purchase_orders.%' OR p.code LIKE 'goods_receipts.%'
    )
    SELECT * FROM actual EXCEPT SELECT * FROM expected
  ) THEN RAISE EXCEPTION 'Procurement RBAC grants differ from the reviewed least-privilege role map.'; END IF;

  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id
    JOIN hms.organizations o ON o.id=r.organization_id JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE (p.code LIKE 'purchase_orders.%' OR p.code LIKE 'goods_receipts.%')
      AND (o.name<>'Hargeisa Group Hospital' OR r.code NOT IN ('admin','finance-manager'))
  ) THEN RAISE EXCEPTION 'Procurement RBAC found a grant on an unrelated role or organization.'; END IF;
END;
$$;

COMMIT;
