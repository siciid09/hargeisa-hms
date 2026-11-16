-- Additive Laboratory workflow migration.
-- This migration deliberately leaves legacy order/result rows intact.
-- It fails before DDL when legacy values cannot be mapped without guessing.
BEGIN;

DO $$
DECLARE
  unexpected text;
  violations text;
BEGIN
  SELECT string_agg(format('%s: %s (%s)', organization, COALESCE(status, '<NULL>'), row_count), ', ' ORDER BY organization,status)
    INTO unexpected
  FROM (
    SELECT o.name AS organization, lo.status, count(*) AS row_count
    FROM hms.lab_orders lo
    JOIN hms.patients p ON p.id=lo.patient_id
    JOIN hms.organizations o ON o.id=p.organization_id
    GROUP BY o.name,lo.status
  ) legacy_statuses
  WHERE status IS NULL OR lower(btrim(status)) NOT IN ('draft','ordered','submitted','in_progress','completed','cancelled');
  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'Laboratory migration stopped: unrecognized hms.lab_orders.status values: %', unexpected
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT string_agg(issue, '; ') INTO violations
  FROM (
    SELECT format('lab_orders invalid status rows=%s', count(*)) AS issue
    FROM hms.lab_orders WHERE status IS NULL OR lower(btrim(status)) NOT IN ('draft','ordered','submitted','in_progress','completed','cancelled')
    HAVING count(*) > 0
    UNION ALL
    SELECT format('specimens invalid status rows=%s', count(*))
    FROM hms.specimens WHERE status IS NULL OR lower(btrim(status)) NOT IN ('pending','collected','received','processing','processed','rejected')
    HAVING count(*) > 0
    UNION ALL
    SELECT format('specimens rejected without reason rows=%s', count(*))
    FROM hms.specimens WHERE lower(btrim(status)) = 'rejected' AND length(btrim(COALESCE(rejection_reason,''))) = 0
    HAVING count(*) > 0
    UNION ALL
    SELECT format('lab_results invalid status rows=%s', count(*))
    FROM hms.lab_results WHERE result_status IS NULL OR lower(btrim(result_status)) NOT IN ('draft','preliminary','final','corrected','cancelled')
    HAVING count(*) > 0
    UNION ALL
    SELECT format('final critical results missing notification fields rows=%s', count(*))
    FROM hms.lab_results
    WHERE lower(btrim(result_status)) IN ('final','corrected')
      AND (critical_result IS NULL OR (critical_result IS TRUE AND (critical_notified_at IS NULL OR critical_notified_to_staff_id IS NULL)))
    HAVING count(*) > 0
    UNION ALL
    SELECT format('result/specimen order mismatches rows=%s', count(*))
    FROM hms.lab_results lr JOIN hms.specimens s ON s.id=lr.specimen_id
    WHERE s.lab_order_id IS NOT NULL AND s.lab_order_id <> lr.lab_order_id
    HAVING count(*) > 0
    UNION ALL
    SELECT format('result/order patient mismatches rows=%s', count(*))
    FROM hms.lab_results lr JOIN hms.lab_orders lo ON lo.id=lr.lab_order_id
    WHERE lo.patient_id <> lr.patient_id
    HAVING count(*) > 0
    UNION ALL
    SELECT format('specimen/order patient mismatches rows=%s', count(*))
    FROM hms.specimens s JOIN hms.lab_orders lo ON lo.id=s.lab_order_id
    WHERE s.patient_id <> lo.patient_id
    HAVING count(*) > 0
    UNION ALL
    SELECT format('duplicate patient/accession pairs=%s', count(*))
    FROM (
      SELECT patient_id, accession_number
      FROM hms.specimens
      WHERE accession_number IS NOT NULL
      GROUP BY patient_id, accession_number
      HAVING count(*) > 1
    ) duplicate_accessions
    HAVING count(*) > 0
  ) preflight_violations;
  IF violations IS NOT NULL THEN
    RAISE EXCEPTION 'Laboratory migration stopped: existing data violates intended constraints: %', violations
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS hms.lab_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_order_id uuid NOT NULL REFERENCES hms.lab_orders(id),
  test_id uuid REFERENCES hms.lab_test_catalog(id),
  legacy_test_id_snapshot uuid,
  test_was_active_snapshot boolean,
  test_code_snapshot text NOT NULL,
  test_name_snapshot text NOT NULL,
  specimen_type_snapshot text,
  reference_range_snapshot text,
  unit_snapshot text,
  legacy_status_snapshot text,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_order_items_status_check
    CHECK (status IN ('draft', 'submitted', 'in_progress', 'completed', 'cancelled'))
);

ALTER TABLE hms.lab_order_items
  ADD COLUMN IF NOT EXISTS legacy_test_id_snapshot uuid,
  ADD COLUMN IF NOT EXISTS test_was_active_snapshot boolean,
  ADD COLUMN IF NOT EXISTS legacy_status_snapshot text;

UPDATE hms.lab_order_items
SET legacy_test_id_snapshot=test_id
WHERE legacy_test_id_snapshot IS NULL AND test_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS lab_order_items_order_test_key
  ON hms.lab_order_items(lab_order_id, test_id) WHERE test_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lab_order_items_id_order_key
  ON hms.lab_order_items(id, lab_order_id);
CREATE INDEX IF NOT EXISTS lab_order_items_order_idx
  ON hms.lab_order_items(lab_order_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS lab_orders_id_patient_key
  ON hms.lab_orders(id, patient_id);
CREATE UNIQUE INDEX IF NOT EXISTS specimens_id_order_key
  ON hms.specimens(id, lab_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS specimens_patient_accession_key
  ON hms.specimens(patient_id, accession_number) WHERE accession_number IS NOT NULL;

-- An order item inherits its tenant from the order's patient. Keep the catalog
-- test in that same tenant even for writes that bypass the application layer.
CREATE OR REPLACE FUNCTION hms.enforce_lab_order_item_organization()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  order_organization_id uuid;
  test_organization_id uuid;
BEGIN
  SELECT p.organization_id INTO order_organization_id
  FROM hms.lab_orders lo
  JOIN hms.patients p ON p.id = lo.patient_id
  WHERE lo.id = NEW.lab_order_id;

  IF order_organization_id IS NULL THEN
    RAISE EXCEPTION 'Laboratory order item references an order without an organization'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.test_id IS NOT NULL THEN
    SELECT c.organization_id INTO test_organization_id
    FROM hms.lab_test_catalog c
    WHERE c.id = NEW.test_id;

    IF test_organization_id IS NOT NULL AND test_organization_id <> order_organization_id THEN
      RAISE EXCEPTION 'Laboratory order item test belongs to a different organization'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lab_order_items_organization_guard ON hms.lab_order_items;
CREATE TRIGGER lab_order_items_organization_guard
  BEFORE INSERT OR UPDATE OF lab_order_id, test_id ON hms.lab_order_items
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_lab_order_item_organization();

-- The original order row/status/test_id are untouched. The source values are
-- also retained on the snapshot so null and orphaned catalog IDs are explicit.
INSERT INTO hms.lab_order_items (
  lab_order_id, test_id, legacy_test_id_snapshot, test_was_active_snapshot,
  test_code_snapshot, test_name_snapshot, specimen_type_snapshot,
  reference_range_snapshot, unit_snapshot, legacy_status_snapshot, status
)
SELECT lo.id, c.id, lo.test_id, c.active,
       COALESCE(c.code, CASE WHEN lo.test_id IS NULL THEN 'LEGACY-UNSPECIFIED' ELSE 'LEGACY-UNRESOLVED' END),
       COALESCE(c.name, CASE WHEN lo.test_id IS NULL THEN 'Legacy laboratory test not recorded' ELSE 'Legacy laboratory test reference unresolved' END),
       c.specimen_type, c.reference_range_text, c.unit, lo.status,
       CASE lower(btrim(lo.status))
         WHEN 'draft' THEN 'draft'
         WHEN 'ordered' THEN 'submitted'
         WHEN 'submitted' THEN 'submitted'
         WHEN 'in_progress' THEN 'in_progress'
         WHEN 'completed' THEN 'completed'
         WHEN 'cancelled' THEN 'cancelled'
       END
FROM hms.lab_orders lo
JOIN hms.patients p ON p.id=lo.patient_id
LEFT JOIN hms.lab_test_catalog c ON c.id = lo.test_id AND c.organization_id=p.organization_id
WHERE NOT EXISTS (
  SELECT 1 FROM hms.lab_order_items oi WHERE oi.lab_order_id = lo.id
);

ALTER TABLE hms.lab_orders
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;

ALTER TABLE hms.specimens
  ADD COLUMN IF NOT EXISTS processing_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN IF NOT EXISTS processing_at timestamptz,
  ADD COLUMN IF NOT EXISTS processed_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN IF NOT EXISTS processed_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE hms.lab_results
  ADD COLUMN IF NOT EXISTS lab_order_item_id uuid,
  ADD COLUMN IF NOT EXISTS version_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS corrected_at timestamptz,
  ADD COLUMN IF NOT EXISTS corrected_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS critical_notified_by_staff_id uuid REFERENCES hms.staff(id),
  ADD COLUMN IF NOT EXISTS critical_notification_method text,
  ADD COLUMN IF NOT EXISTS critical_notification_notes text;

DO $$
DECLARE missing_count bigint;
BEGIN
  SELECT count(*) INTO missing_count FROM hms.lab_results
  WHERE lower(btrim(result_status)) IN ('final','corrected')
    AND (critical_result IS NULL OR (critical_result IS TRUE AND (critical_notified_at IS NULL OR critical_notified_to_staff_id IS NULL
      OR critical_notified_by_staff_id IS NULL OR length(btrim(COALESCE(critical_notification_method,'')))=0)));
  IF missing_count > 0 THEN
    RAISE EXCEPTION 'Laboratory migration stopped: % finalized critical results lack complete notification history; reconcile them explicitly before retrying', missing_count
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

DO $$
DECLARE ambiguous_count bigint;
BEGIN
  SELECT count(*) INTO ambiguous_count
  FROM hms.lab_results lr
  WHERE lr.lab_order_item_id IS NULL AND (
    SELECT count(*) FROM hms.lab_order_items oi
    WHERE oi.lab_order_id=lr.lab_order_id
      AND oi.legacy_test_id_snapshot IS NOT DISTINCT FROM (SELECT lo.test_id FROM hms.lab_orders lo WHERE lo.id=lr.lab_order_id)
  ) <> 1;
  IF ambiguous_count > 0 THEN
    RAISE EXCEPTION 'Laboratory migration stopped: % existing results do not map unambiguously to one ordered test item', ambiguous_count
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

UPDATE hms.lab_results lr
SET lab_order_item_id=oi.id
FROM hms.lab_order_items oi, hms.lab_orders lo
WHERE lr.lab_order_item_id IS NULL AND lo.id=lr.lab_order_id
  AND oi.lab_order_id=lr.lab_order_id
  AND oi.legacy_test_id_snapshot IS NOT DISTINCT FROM lo.test_id;

ALTER TABLE hms.lab_results ALTER COLUMN lab_order_item_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS lab_results_order_item_idx ON hms.lab_results(lab_order_item_id);

CREATE TABLE IF NOT EXISTS hms.lab_result_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_result_id uuid NOT NULL REFERENCES hms.lab_results(id),
  version_number integer NOT NULL,
  snapshot jsonb NOT NULL,
  correction_reason text NOT NULL,
  actor_staff_id uuid NOT NULL REFERENCES hms.staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_result_versions_number_positive CHECK (version_number > 0),
  CONSTRAINT lab_result_versions_result_number_key UNIQUE (lab_result_id, version_number)
);
CREATE INDEX IF NOT EXISTS lab_result_versions_result_idx
  ON hms.lab_result_versions(lab_result_id, version_number DESC);

CREATE INDEX IF NOT EXISTS lab_orders_status_ordered_idx
  ON hms.lab_orders(status, ordered_at DESC);
CREATE INDEX IF NOT EXISTS specimens_status_created_idx
  ON hms.specimens(status, created_at DESC);
CREATE INDEX IF NOT EXISTS lab_results_status_created_idx
  ON hms.lab_results(result_status, created_at DESC);
CREATE INDEX IF NOT EXISTS lab_results_critical_pending_idx
  ON hms.lab_results(created_at DESC) WHERE critical_result = true AND critical_notified_at IS NULL;

DO $$
DECLARE
  constraint_spec record;
BEGIN
  FOR constraint_spec IN
    SELECT * FROM (VALUES
      ('lab_orders'::text, 'lab_orders_workflow_status_check'::text,
       'CHECK (status IS NOT NULL AND lower(btrim(status)) IN (''draft'',''ordered'',''submitted'',''in_progress'',''completed'',''cancelled''))'),
      ('specimens', 'specimens_workflow_status_check',
       'CHECK (status IS NOT NULL AND lower(btrim(status)) IN (''pending'',''collected'',''received'',''processing'',''processed'',''rejected''))'),
      ('specimens', 'specimens_rejection_reason_check',
       'CHECK (status IS NOT NULL AND (lower(btrim(status)) <> ''rejected'' OR length(trim(COALESCE(rejection_reason,''''))) > 0))'),
      ('lab_results', 'lab_results_workflow_status_check',
       'CHECK (result_status IS NOT NULL AND lower(btrim(result_status)) IN (''draft'',''preliminary'',''final'',''corrected'',''cancelled''))'),
      ('lab_order_items', 'lab_order_items_status_check',
       'CHECK (status IS NOT NULL AND status IN (''draft'',''submitted'',''in_progress'',''completed'',''cancelled''))'),
      ('lab_result_versions', 'lab_result_versions_number_positive',
       'CHECK (version_number IS NOT NULL AND version_number > 0)'),
      ('lab_results', 'lab_results_version_number_check',
       'CHECK (version_number IS NOT NULL AND version_number > 0)'),
      ('lab_results', 'lab_results_critical_final_notification_check',
       'CHECK (result_status IS NOT NULL AND (lower(btrim(result_status)) NOT IN (''final'',''corrected'') OR (critical_result IS NOT NULL AND (critical_result IS FALSE OR (critical_notified_at IS NOT NULL AND critical_notified_to_staff_id IS NOT NULL AND critical_notified_by_staff_id IS NOT NULL AND length(btrim(COALESCE(critical_notification_method,''''))) > 0)))))')
    ) AS specs(table_name,constraint_name,constraint_definition)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='hms' AND t.relname=constraint_spec.table_name AND c.conname=constraint_spec.constraint_name
    ) THEN
      EXECUTE format('ALTER TABLE hms.%I ADD CONSTRAINT %I %s', constraint_spec.table_name, constraint_spec.constraint_name, constraint_spec.constraint_definition);
    END IF;
    EXECUTE format('ALTER TABLE hms.%I VALIDATE CONSTRAINT %I', constraint_spec.table_name, constraint_spec.constraint_name);
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='hms' AND t.relname='lab_results' AND c.conname='lab_results_order_item_order_fk'
  ) THEN
    ALTER TABLE hms.lab_results ADD CONSTRAINT lab_results_order_item_order_fk
      FOREIGN KEY (lab_order_item_id, lab_order_id) REFERENCES hms.lab_order_items(id, lab_order_id);
  END IF;
  ALTER TABLE hms.lab_results VALIDATE CONSTRAINT lab_results_order_item_order_fk;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='hms' AND t.relname='specimens' AND c.conname='specimens_order_patient_fk'
  ) THEN
    ALTER TABLE hms.specimens ADD CONSTRAINT specimens_order_patient_fk
      FOREIGN KEY (lab_order_id, patient_id) REFERENCES hms.lab_orders(id, patient_id);
  END IF;
  ALTER TABLE hms.specimens VALIDATE CONSTRAINT specimens_order_patient_fk;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='hms' AND t.relname='lab_results' AND c.conname='lab_results_order_patient_fk'
  ) THEN
    ALTER TABLE hms.lab_results ADD CONSTRAINT lab_results_order_patient_fk
      FOREIGN KEY (lab_order_id, patient_id) REFERENCES hms.lab_orders(id, patient_id);
  END IF;
  ALTER TABLE hms.lab_results VALIDATE CONSTRAINT lab_results_order_patient_fk;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='hms' AND t.relname='lab_results' AND c.conname='lab_results_specimen_order_fk'
  ) THEN
    ALTER TABLE hms.lab_results ADD CONSTRAINT lab_results_specimen_order_fk
      FOREIGN KEY (specimen_id, lab_order_id) REFERENCES hms.specimens(id, lab_order_id);
  END IF;
  ALTER TABLE hms.lab_results VALIDATE CONSTRAINT lab_results_specimen_order_fk;
END $$;

-- Reconcile permission metadata by code without granting any role access.
WITH permission_seed(code,name,module,description) AS (VALUES
  ('lab_orders.submit','Submit Laboratory Orders','laboratory','Submit a draft laboratory order'),
  ('specimens.process','Process Specimens','laboratory','Move a received specimen through processing'),
  ('specimens.reject','Reject Specimens','laboratory','Reject a specimen with a required reason'),
  ('lab_results.verify','Verify Laboratory Results','laboratory','Verify and finalize preliminary results'),
  ('lab_results.correct','Correct Final Laboratory Results','laboratory','Create an audited correction to a finalized result'),
  ('lab_results.critical_notify','Record Critical Result Notification','laboratory','Record a complete notification of a critical result')
)
INSERT INTO hms.permissions(code,name,module,description)
SELECT code,name,module,description FROM permission_seed
ON CONFLICT (code) DO UPDATE SET
  name=EXCLUDED.name,
  module=EXCLUDED.module,
  description=EXCLUDED.description;

COMMIT;
