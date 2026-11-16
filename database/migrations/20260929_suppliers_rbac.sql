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
    RAISE EXCEPTION 'Supplier RBAC migration stopped: the verified organization baseline changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.permissions WHERE code LIKE 'suppliers.%') THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: unexpected Supplier permission catalog rows exist.';
  END IF;

  SELECT count(*) INTO actual_role_count
  FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id
  WHERE (o.name='Hargeisa Group Hospital' AND r.code IN (
    'admin','finance-manager','billing-officer','cashier','laboratory-technician',
    'laboratory-verifier','nurse','doctor'
  )) OR (o.name='Test Hospital B' AND r.code='b-admin');
  IF actual_role_count <> 9 THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: expected existing role catalog changed.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('Hargeisa Group Hospital','admin','b81ffcecd5b5541fafda07b1c4a1d3ba'),
      ('Hargeisa Group Hospital','billing-officer','5068ff9834a712570e19b2427486d592'),
      ('Hargeisa Group Hospital','cashier','0dcef5b2553916675ff570f86535a5af'),
      ('Hargeisa Group Hospital','finance-manager','fa536b18e09767a10275379fbddf8b56'),
      ('Hargeisa Group Hospital','laboratory-technician','a4d6aa7fd0639d892daa664cc0c6219d'),
      ('Hargeisa Group Hospital','laboratory-verifier','f8cbf1234a90ce282e438bc60003bcfe'),
      ('Hargeisa Group Hospital','nurse','d5e167cc268b7a91171d1e17ac2ac6b1'),
      ('Hargeisa Group Hospital','doctor','e61fdb59bd7e73f3832a3cc2faabd3e8'),
      ('Test Hospital B','b-admin','e9b91717d35e4f88bedcc91fbcd1bd64')
    ) AS expected(organization_name,role_code,fingerprint)
    LEFT JOIN hms.organizations o ON o.name=expected.organization_name
    LEFT JOIN hms.roles r ON r.organization_id=o.id AND r.code=expected.role_code
    LEFT JOIN LATERAL (
      SELECT md5(coalesce(string_agg(DISTINCT p.code,',' ORDER BY p.code),'')) fingerprint
      FROM hms.role_permissions rp
      LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=r.id
    ) actual ON true
    WHERE r.id IS NULL OR actual.fingerprint IS DISTINCT FROM expected.fingerprint
  ) THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: one or more role-permission fingerprints changed since discovery.';
  END IF;

  SELECT count(*) INTO actual_user_role_count FROM hms.user_roles;
  SELECT md5(coalesce(string_agg(
    md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),
      coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,''))),
    ',' ORDER BY md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),
      coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,'')))
  ),'')) INTO actual_user_role_fingerprint FROM hms.user_roles;
  IF actual_user_role_count <> 5 OR actual_user_role_fingerprint <> 'b2fc094363c016a983bb62b560997c43' THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: existing user-role assignments changed since discovery.';
  END IF;
END;
$$;

INSERT INTO hms.permissions (code,name,module,description) VALUES
  ('suppliers.read','Read suppliers','suppliers','View organization-scoped supplier records and history.'),
  ('suppliers.create','Create suppliers','suppliers','Create supplier directory records in the active organization.'),
  ('suppliers.update','Update suppliers','suppliers','Update supplier directory contact and tax information.'),
  ('suppliers.activate','Activate suppliers','suppliers','Activate an inactive supplier for new transactions.'),
  ('suppliers.deactivate','Deactivate suppliers','suppliers','Deactivate a supplier while retaining historical references.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.permissions WHERE code = ANY(ARRAY[
    'suppliers.read','suppliers.create','suppliers.update','suppliers.activate','suppliers.deactivate'
  ])) <> 5 THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: permission catalog insert did not produce the expected entries.';
  END IF;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT r.id,p.id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
  JOIN hms.permissions p ON p.code IN ('suppliers.read','suppliers.create','suppliers.update','suppliers.activate','suppliers.deactivate')
  WHERE r.code IN ('admin','finance-manager')
  ON CONFLICT DO NOTHING;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT r.id,p.id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
  JOIN hms.permissions p ON p.code IN ('suppliers.read','suppliers.create','suppliers.update')
  WHERE r.code='billing-officer'
  ON CONFLICT DO NOTHING;

  INSERT INTO hms.role_permissions (role_id,permission_id)
  SELECT r.id,p.id
  FROM hms.roles r
  JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
  JOIN hms.permissions p ON p.code='suppliers.read'
  WHERE r.code='cashier'
  ON CONFLICT DO NOTHING;

  IF EXISTS (
    WITH expected(role_code,permission_code) AS (
      VALUES
        ('admin','suppliers.read'),('admin','suppliers.create'),('admin','suppliers.update'),('admin','suppliers.activate'),('admin','suppliers.deactivate'),
        ('finance-manager','suppliers.read'),('finance-manager','suppliers.create'),('finance-manager','suppliers.update'),('finance-manager','suppliers.activate'),('finance-manager','suppliers.deactivate'),
        ('billing-officer','suppliers.read'),('billing-officer','suppliers.create'),('billing-officer','suppliers.update'),
        ('cashier','suppliers.read')
    ), actual AS (
      SELECT r.code role_code,p.code permission_code
      FROM hms.role_permissions rp
      JOIN hms.roles r ON r.id=rp.role_id
      JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
      JOIN hms.permissions p ON p.id=rp.permission_id AND p.code LIKE 'suppliers.%'
    )
    SELECT * FROM expected EXCEPT SELECT * FROM actual
  ) OR EXISTS (
    WITH expected(role_code,permission_code) AS (
      VALUES
        ('admin','suppliers.read'),('admin','suppliers.create'),('admin','suppliers.update'),('admin','suppliers.activate'),('admin','suppliers.deactivate'),
        ('finance-manager','suppliers.read'),('finance-manager','suppliers.create'),('finance-manager','suppliers.update'),('finance-manager','suppliers.activate'),('finance-manager','suppliers.deactivate'),
        ('billing-officer','suppliers.read'),('billing-officer','suppliers.create'),('billing-officer','suppliers.update'),
        ('cashier','suppliers.read')
    ), actual AS (
      SELECT r.code role_code,p.code permission_code
      FROM hms.role_permissions rp
      JOIN hms.roles r ON r.id=rp.role_id
      JOIN hms.organizations o ON o.id=r.organization_id AND o.name='Hargeisa Group Hospital'
      JOIN hms.permissions p ON p.id=rp.permission_id AND p.code LIKE 'suppliers.%'
    )
    SELECT * FROM actual EXCEPT SELECT * FROM expected
  ) THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: resulting Supplier role grants differ from the reviewed least-privilege map.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp
    JOIN hms.roles r ON r.id=rp.role_id
    JOIN hms.organizations o ON o.id=r.organization_id
    JOIN hms.permissions p ON p.id=rp.permission_id AND p.code LIKE 'suppliers.%'
    WHERE o.name <> 'Hargeisa Group Hospital'
       OR r.code NOT IN ('admin','finance-manager','billing-officer','cashier')
  ) THEN
    RAISE EXCEPTION 'Supplier RBAC migration stopped: an unrelated role or organization has Supplier grants.';
  END IF;
END;
$$;

COMMIT;
