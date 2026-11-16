-- Least-privilege Insurance grants for existing Hargeisa finance roles only.
-- This migration never changes roles or user-role assignments and never grants Test Hospital B.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE hms.role_permissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE hms.user_roles IN SHARE MODE;

CREATE TEMP TABLE insurance_permission_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL
) ON COMMIT DROP;
INSERT INTO insurance_permission_catalog VALUES
  ('payers.read','Read Insurance providers','View organization-scoped Insurance providers.'),
  ('payers.create','Create Insurance providers','Create a provider in the authenticated organization.'),
  ('payers.update','Update Insurance providers','Update provider contact and catalog details.'),
  ('payers.deactivate','Deactivate Insurance providers','Deactivate or reactivate providers without removing their history.'),
  ('patient_coverages.read','Read patient policies','View organization-scoped patient policy and coverage records.'),
  ('patient_coverages.create','Create patient policies','Create policies for same-organization patients and providers.'),
  ('patient_coverages.update','Update patient policies','Update non-historical policy details.'),
  ('patient_coverages.activate','Activate patient policies','Activate an in-date policy with an active provider.'),
  ('patient_coverages.deactivate','Deactivate patient policies','Deactivate a policy while preserving its history.'),
  ('patient_coverages.cancel','Cancel patient policies','Cancel a policy through its audited lifecycle action.'),
  ('insurance_eligibility.read','Read policy eligibility history','View manually recorded eligibility history.'),
  ('insurance_eligibility.check','Record manual eligibility','Record a manually obtained eligibility result; no live payer verification is implied.'),
  ('claims.read','Read Insurance claims','View organization-scoped claims and Billing source references.'),
  ('claims.create','Create Insurance claims','Create a draft claim from an issued same-organization Billing invoice.'),
  ('claims.update','Update draft Insurance claims','Update permitted draft claim notes only.'),
  ('claims.submit','Submit Insurance claims','Mark a validated claim as submitted to the payer outside this system.'),
  ('claims.approve','Record claim acceptance or approval','Record a manually obtained payer acceptance or approval decision.'),
  ('claims.reject','Record claim rejection','Record a manually obtained payer rejection decision with reason.'),
  ('claims.cancel','Cancel draft Insurance claims','Cancel a draft claim without changing Billing or Payments.');

CREATE TEMP TABLE insurance_role_grants (
  role_code text NOT NULL,
  permission_code text NOT NULL REFERENCES insurance_permission_catalog(code),
  PRIMARY KEY(role_code,permission_code)
) ON COMMIT DROP;

INSERT INTO insurance_role_grants SELECT 'admin',code FROM insurance_permission_catalog;
INSERT INTO insurance_role_grants VALUES
  ('finance-manager','payers.read'),('finance-manager','payers.create'),('finance-manager','payers.update'),('finance-manager','payers.deactivate'),
  ('finance-manager','patient_coverages.read'),('finance-manager','patient_coverages.create'),('finance-manager','patient_coverages.update'),
  ('finance-manager','patient_coverages.activate'),('finance-manager','patient_coverages.deactivate'),('finance-manager','patient_coverages.cancel'),
  ('finance-manager','insurance_eligibility.read'),('finance-manager','insurance_eligibility.check'),
  ('finance-manager','claims.read'),('finance-manager','claims.create'),('finance-manager','claims.update'),('finance-manager','claims.submit'),
  ('finance-manager','claims.approve'),('finance-manager','claims.reject'),('finance-manager','claims.cancel'),
  ('billing-officer','payers.read'),('billing-officer','patient_coverages.read'),('billing-officer','patient_coverages.create'),
  ('billing-officer','patient_coverages.update'),('billing-officer','patient_coverages.activate'),('billing-officer','patient_coverages.deactivate'),
  ('billing-officer','insurance_eligibility.read'),('billing-officer','insurance_eligibility.check'),
  ('billing-officer','claims.read'),('billing-officer','claims.create'),('billing-officer','claims.update'),('billing-officer','claims.submit'),
  ('cashier','payers.read'),('cashier','patient_coverages.read'),('cashier','insurance_eligibility.read');

DO $$
DECLARE
  hgh_id uuid;
  expected_org_count integer;
  role_count integer;
BEGIN
  SELECT count(*) INTO expected_org_count FROM hms.organizations
  WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B');
  IF expected_org_count<>3 OR (SELECT count(*) FROM hms.organizations)<>3 THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: organization inventory changed';
  END IF;
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.permissions p JOIN insurance_permission_catalog c USING(code)
    WHERE p.name<>c.name OR p.module<>'insurance' OR coalesce(p.description,'')<>c.description
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: an Insurance permission has conflicting metadata';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.permissions p
    WHERE (p.code LIKE 'payers.%' OR p.code LIKE 'patient_coverages.%' OR p.code LIKE 'insurance_eligibility.%' OR p.code LIKE 'claims.%')
      AND NOT EXISTS (SELECT 1 FROM insurance_permission_catalog c WHERE c.code=p.code)
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: unreviewed Insurance permission codes already exist';
  END IF;

  SELECT count(*) INTO role_count FROM hms.roles
  WHERE organization_id=hgh_id AND active AND NOT is_system_role
    AND code IN ('admin','billing-officer','finance-manager','cashier')
    AND name IN ('Administrator','Billing Officer','Finance Manager','Cashier');
  IF role_count<>4 THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: expected existing Hargeisa finance roles are not uniquely present';
  END IF;
  IF EXISTS (
    SELECT code FROM (VALUES ('admin'),('billing-officer'),('finance-manager'),('cashier')) x(code)
    GROUP BY code HAVING (SELECT count(*) FROM hms.roles r WHERE r.organization_id=hgh_id AND r.code=x.code AND r.active AND NOT r.is_system_role)<>1
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: duplicate Hargeisa finance role codes found';
  END IF;
END $$;

CREATE TEMP TABLE insurance_role_permissions_before ON COMMIT DROP AS
SELECT r.id AS role_id,r.organization_id,r.code AS role_code,
  md5(coalesce(string_agg(DISTINCT p.code,E'\n' ORDER BY p.code),'')) AS fingerprint
FROM hms.roles r LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id
LEFT JOIN hms.permissions p ON p.id=rp.permission_id
GROUP BY r.id,r.organization_id,r.code;

CREATE TEMP TABLE insurance_role_permission_codes_before ON COMMIT DROP AS
SELECT rp.role_id,p.code AS permission_code
FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id;

CREATE TEMP TABLE insurance_user_roles_before ON COMMIT DROP AS
SELECT md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,
  coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,
  coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint
FROM hms.user_roles ur;

INSERT INTO hms.permissions(code,name,module,description)
SELECT code,name,'insurance',description FROM insurance_permission_catalog
ON CONFLICT (code) DO NOTHING;

INSERT INTO hms.role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM insurance_role_grants g
JOIN hms.roles r ON r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital') AND r.code=g.role_code AND r.active
JOIN hms.permissions p ON p.code=g.permission_code
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  hgh_id uuid;
BEGIN
  SELECT id INTO hgh_id FROM hms.organizations WHERE name='Hargeisa Group Hospital';

  IF EXISTS (
    SELECT 1 FROM hms.roles r JOIN insurance_role_permissions_before b ON b.role_id=r.id
    WHERE (r.organization_id IS DISTINCT FROM hgh_id OR r.code NOT IN ('admin','billing-officer','finance-manager','cashier'))
      AND b.fingerprint<>md5(coalesce((SELECT string_agg(p.code,E'\n' ORDER BY p.code)
        FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id WHERE rp.role_id=r.id),''))
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: an unrelated role permission set changed';
  END IF;

  IF (SELECT fingerprint FROM insurance_user_roles_before)
     <> md5(coalesce((SELECT string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,
         coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,
         coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id) FROM hms.user_roles ur),'')) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: user-role assignments changed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE p.code IN (SELECT code FROM insurance_permission_catalog)
      AND (r.organization_id IS DISTINCT FROM hgh_id OR r.code NOT IN ('admin','billing-officer','finance-manager','cashier'))
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: Insurance permissions were granted outside Hargeisa finance roles';
  END IF;

  IF EXISTS (
    SELECT 1 FROM insurance_role_grants g
    JOIN hms.roles r ON r.organization_id=hgh_id AND r.code=g.role_code
    JOIN hms.permissions p ON p.code=g.permission_code
    LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id AND rp.permission_id=p.id
    WHERE rp.role_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: an intended role permission grant is missing';
  END IF;

  IF EXISTS (
    SELECT role_id,permission_code FROM insurance_role_permission_codes_before
    WHERE permission_code NOT IN (SELECT code FROM insurance_permission_catalog)
    EXCEPT
    SELECT rp.role_id,p.code FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE p.code NOT IN (SELECT code FROM insurance_permission_catalog)
  ) OR EXISTS (
    SELECT rp.role_id,p.code FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
    WHERE p.code NOT IN (SELECT code FROM insurance_permission_catalog)
    EXCEPT
    SELECT role_id,permission_code FROM insurance_role_permission_codes_before
    WHERE permission_code NOT IN (SELECT code FROM insurance_permission_catalog)
  ) THEN
    RAISE EXCEPTION 'Insurance RBAC stopped: a non-Insurance role permission changed';
  END IF;
END $$;

COMMIT;
