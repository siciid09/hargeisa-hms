-- Additive Radiology workflow on the existing Imaging tables.
-- Legacy records remain in place. Unknown values/relationships abort the whole migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  invalid_statuses text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM hms.organizations
    WHERE id = '0e101720-386e-490a-9a64-d733420f9047'
      AND name = 'Hargeisa Group Hospital'
  ) OR NOT EXISTS (
    SELECT 1 FROM hms.organizations
    WHERE id = '353fd83f-995a-4fbc-97e3-9ea54170a96a'
      AND name = 'Test Hospital B'
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: approved organization identities did not match';
  END IF;

  SELECT string_agg(format('orders=%s', status), ', ' ORDER BY status)
    INTO invalid_statuses
  FROM (
    SELECT status FROM hms.imaging_orders
    WHERE status IS NULL OR status NOT IN ('ordered','scheduled','in_progress','performed','completed','cancelled')
    GROUP BY status
    UNION ALL
    SELECT status FROM hms.imaging_reports
    WHERE status IS NULL OR status NOT IN ('draft','preliminary','verified','amended','cancelled')
    GROUP BY status
  ) invalid;
  IF invalid_statuses IS NOT NULL THEN
    RAISE EXCEPTION 'Radiology migration stopped: unrecognized legacy status values: %', invalid_statuses
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.imaging_orders io
    LEFT JOIN hms.service_requests sr ON sr.id = io.service_request_id
    LEFT JOIN hms.patients p ON p.id = io.patient_id
    LEFT JOIN hms.facilities f ON f.id = sr.facility_id
    WHERE sr.id IS NULL OR p.id IS NULL OR sr.request_type <> 'imaging'
       OR sr.patient_id <> io.patient_id OR f.organization_id <> p.organization_id
       OR io.encounter_id IS DISTINCT FROM sr.encounter_id
       OR (io.encounter_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM hms.encounters e
         JOIN hms.facilities ef ON ef.id = e.facility_id
         WHERE e.id = io.encounter_id AND e.patient_id = io.patient_id
           AND ef.organization_id = p.organization_id
       ))
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: existing order/service-request/patient/encounter relationships are inconsistent'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.imaging_studies ims
    LEFT JOIN hms.imaging_orders io ON io.id = ims.imaging_order_id
    LEFT JOIN hms.patients p ON p.id = ims.patient_id
    WHERE io.id IS NULL OR p.id IS NULL OR io.patient_id <> ims.patient_id
  ) OR EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    LEFT JOIN hms.imaging_orders io ON io.id = ir.imaging_order_id
    LEFT JOIN hms.patients p ON p.id = ir.patient_id
    LEFT JOIN hms.encounters e ON e.id = ir.encounter_id
    LEFT JOIN hms.facilities ef ON ef.id = e.facility_id
    LEFT JOIN hms.staff s ON s.id = ir.radiologist_staff_id
    WHERE io.id IS NULL OR p.id IS NULL OR io.patient_id <> ir.patient_id
       OR (ir.encounter_id IS NOT NULL AND (io.encounter_id IS DISTINCT FROM ir.encounter_id
           OR e.patient_id <> ir.patient_id OR ef.organization_id <> p.organization_id))
       OR (ir.radiologist_staff_id IS NOT NULL AND s.organization_id <> p.organization_id)
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: existing study/report relationships are inconsistent'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    WHERE (SELECT count(*) FROM hms.imaging_studies ims
           WHERE ims.imaging_order_id = ir.imaging_order_id) <> 1
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: each legacy report must resolve to exactly one study; no records were reassigned'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT ir.imaging_order_id
    FROM hms.imaging_reports ir
    GROUP BY ir.imaging_order_id
    HAVING count(*) > (SELECT count(*) FROM hms.imaging_studies ims
                       WHERE ims.imaging_order_id=ir.imaging_order_id)
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: multiple current reports would map to one study';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.imaging_orders
    WHERE (status IN ('scheduled','in_progress','performed','completed') AND scheduled_at IS NULL)
       OR (status IN ('performed','completed') AND performed_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: order state/timestamp combinations are inconsistent'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (
      SELECT p.organization_id, ims.accession_number
      FROM hms.imaging_studies ims JOIN hms.patients p ON p.id = ims.patient_id
      WHERE ims.accession_number IS NOT NULL
      GROUP BY p.organization_id, ims.accession_number HAVING count(*) > 1
    ) duplicates
  ) OR EXISTS (
    SELECT 1 FROM (
      SELECT ims.study_instance_uid
      FROM hms.imaging_studies ims
      WHERE ims.study_instance_uid IS NOT NULL
      GROUP BY ims.study_instance_uid HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: duplicate accession or Study Instance UID exists'
      USING ERRCODE = 'unique_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    JOIN hms.imaging_studies ims ON ims.imaging_order_id = ir.imaging_order_id
    WHERE ir.patient_id <> ims.patient_id
  ) THEN
    RAISE EXCEPTION 'Radiology migration stopped: report and study patients do not match'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

ALTER TABLE hms.imaging_orders
  ADD COLUMN IF NOT EXISTS organization_id uuid;
ALTER TABLE hms.imaging_studies
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE hms.imaging_reports
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS imaging_study_id uuid,
  ADD COLUMN IF NOT EXISTS is_critical boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS current_version integer NOT NULL DEFAULT 1;

UPDATE hms.imaging_orders io
SET organization_id = p.organization_id
FROM hms.patients p
WHERE p.id = io.patient_id AND io.organization_id IS NULL;

UPDATE hms.imaging_studies ims
SET organization_id = p.organization_id
FROM hms.patients p
WHERE p.id = ims.patient_id AND ims.organization_id IS NULL;

UPDATE hms.imaging_reports ir
SET organization_id = p.organization_id
FROM hms.patients p
WHERE p.id = ir.patient_id AND ir.organization_id IS NULL;

-- Existing studies had no lifecycle column. Keep them explicitly unclassified;
-- staff can move them into the controlled workflow after confirming their state.
UPDATE hms.imaging_studies
SET status = 'legacy_unclassified'
WHERE status IS NULL;

-- A pre-existing report is linked only when its order has one unambiguous study.
UPDATE hms.imaging_reports ir
SET imaging_study_id = (
  SELECT ims.id FROM hms.imaging_studies ims
  WHERE ims.imaging_order_id = ir.imaging_order_id
  LIMIT 1
)
WHERE ir.imaging_study_id IS NULL
  AND (SELECT count(*) FROM hms.imaging_studies ims
       WHERE ims.imaging_order_id = ir.imaging_order_id) = 1;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.imaging_orders WHERE organization_id IS NULL)
     OR EXISTS (SELECT 1 FROM hms.imaging_studies WHERE organization_id IS NULL OR imaging_order_id IS NULL OR status IS NULL)
     OR EXISTS (SELECT 1 FROM hms.imaging_reports WHERE organization_id IS NULL OR imaging_study_id IS NULL) THEN
    RAISE EXCEPTION 'Radiology migration stopped: organization or exact study relationship could not be resolved';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.imaging_orders io JOIN hms.patients p ON p.id=io.patient_id
    WHERE io.organization_id<>p.organization_id
  ) OR EXISTS (
    SELECT 1 FROM hms.imaging_studies ims JOIN hms.patients p ON p.id=ims.patient_id
    WHERE ims.organization_id<>p.organization_id
  ) OR EXISTS (
    SELECT 1 FROM hms.imaging_reports ir JOIN hms.patients p ON p.id=ir.patient_id
    WHERE ir.organization_id<>p.organization_id
  ) THEN RAISE EXCEPTION 'Radiology migration postflight found an organization mismatch'; END IF;
END;
$$;

ALTER TABLE hms.imaging_orders ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.imaging_studies
  ALTER COLUMN organization_id SET NOT NULL,
  ALTER COLUMN imaging_order_id SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'received',
  ALTER COLUMN status SET NOT NULL;
ALTER TABLE hms.imaging_reports
  ALTER COLUMN organization_id SET NOT NULL,
  ALTER COLUMN imaging_study_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_orders'::regclass AND conname='imaging_orders_organization_id_fkey') THEN
    ALTER TABLE hms.imaging_orders ADD CONSTRAINT imaging_orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_studies'::regclass AND conname='imaging_studies_organization_id_fkey') THEN
    ALTER TABLE hms.imaging_studies ADD CONSTRAINT imaging_studies_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_reports'::regclass AND conname='imaging_reports_organization_id_fkey') THEN
    ALTER TABLE hms.imaging_reports ADD CONSTRAINT imaging_reports_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_reports'::regclass AND conname='imaging_reports_imaging_study_id_fkey') THEN
    ALTER TABLE hms.imaging_reports ADD CONSTRAINT imaging_reports_imaging_study_id_fkey FOREIGN KEY (imaging_study_id) REFERENCES hms.imaging_studies(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_orders'::regclass AND conname='imaging_orders_workflow_check') THEN
    ALTER TABLE hms.imaging_orders ADD CONSTRAINT imaging_orders_workflow_check CHECK (
      status IN ('ordered','scheduled','in_progress','performed','completed','cancelled')
      AND (status NOT IN ('scheduled','in_progress','performed','completed') OR scheduled_at IS NOT NULL)
      AND (status NOT IN ('performed','completed') OR performed_at IS NOT NULL)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_studies'::regclass AND conname='imaging_studies_workflow_check') THEN
    ALTER TABLE hms.imaging_studies ADD CONSTRAINT imaging_studies_workflow_check CHECK (
      status IN ('legacy_unclassified','received','in_reporting','reported','cancelled')
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.imaging_reports'::regclass AND conname='imaging_reports_workflow_check') THEN
    ALTER TABLE hms.imaging_reports ADD CONSTRAINT imaging_reports_workflow_check CHECK (
      status IN ('draft','preliminary','verified','amended','cancelled')
      AND current_version >= 1
      AND (status <> 'verified' OR verified_at IS NOT NULL)
    ) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.imaging_orders VALIDATE CONSTRAINT imaging_orders_organization_id_fkey;
ALTER TABLE hms.imaging_studies VALIDATE CONSTRAINT imaging_studies_organization_id_fkey;
ALTER TABLE hms.imaging_reports VALIDATE CONSTRAINT imaging_reports_organization_id_fkey;
ALTER TABLE hms.imaging_reports VALIDATE CONSTRAINT imaging_reports_imaging_study_id_fkey;
ALTER TABLE hms.imaging_orders VALIDATE CONSTRAINT imaging_orders_workflow_check;
ALTER TABLE hms.imaging_studies VALIDATE CONSTRAINT imaging_studies_workflow_check;
ALTER TABLE hms.imaging_reports VALIDATE CONSTRAINT imaging_reports_workflow_check;

CREATE TABLE IF NOT EXISTS hms.imaging_report_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  imaging_report_id uuid NOT NULL REFERENCES hms.imaging_reports(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  status text NOT NULL CHECK (status IN ('verified','amended')),
  imaging_order_id uuid NOT NULL REFERENCES hms.imaging_orders(id),
  imaging_study_id uuid NOT NULL REFERENCES hms.imaging_studies(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  encounter_id uuid REFERENCES hms.encounters(id),
  radiologist_staff_id uuid REFERENCES hms.staff(id),
  findings text,
  impression text,
  issued_at timestamptz,
  verified_at timestamptz,
  is_critical boolean NOT NULL,
  metadata jsonb NOT NULL,
  changed_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  correction_reason text NOT NULL CHECK (length(btrim(correction_reason)) > 0),
  CONSTRAINT imaging_report_versions_report_version_key UNIQUE (imaging_report_id, version_number)
);

CREATE TABLE IF NOT EXISTS hms.imaging_critical_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  imaging_report_id uuid NOT NULL REFERENCES hms.imaging_reports(id),
  event_type text NOT NULL CHECK (event_type IN ('notification_documented','acknowledgement_recorded')),
  recipient text NOT NULL CHECK (length(btrim(recipient)) > 0),
  contact_method text,
  event_note text,
  recorded_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imaging_critical_events_contact_method_check CHECK (
    (event_type = 'notification_documented' AND contact_method IS NOT NULL AND contact_method IN ('phone','in_person','secure_message','other'))
    OR (event_type = 'acknowledgement_recorded' AND contact_method IS NULL)
  )
);

CREATE OR REPLACE FUNCTION hms.enforce_imaging_order_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  patient_org uuid;
  request_patient uuid;
  request_encounter uuid;
  request_type text;
  request_org uuid;
  encounter_patient uuid;
  encounter_org uuid;
BEGIN
  SELECT p.organization_id INTO patient_org FROM hms.patients p WHERE p.id = NEW.patient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imaging order patient was not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF NEW.organization_id IS NULL THEN NEW.organization_id := patient_org; END IF;
  IF NEW.organization_id <> patient_org THEN RAISE EXCEPTION 'Imaging order organization does not match patient' USING ERRCODE='check_violation'; END IF;

  SELECT sr.patient_id, sr.encounter_id, sr.request_type, f.organization_id
    INTO request_patient, request_encounter, request_type, request_org
  FROM hms.service_requests sr JOIN hms.facilities f ON f.id=sr.facility_id
  WHERE sr.id=NEW.service_request_id;
  IF NOT FOUND OR request_type <> 'imaging' OR request_patient <> NEW.patient_id OR request_org <> patient_org THEN
    RAISE EXCEPTION 'Imaging order must reference an Imaging service request for the same patient and organization' USING ERRCODE='check_violation';
  END IF;
  IF NEW.encounter_id IS DISTINCT FROM request_encounter THEN
    RAISE EXCEPTION 'Imaging order encounter must match its service request encounter' USING ERRCODE='check_violation';
  END IF;
  IF NEW.encounter_id IS NOT NULL THEN
    SELECT e.patient_id, f.organization_id INTO encounter_patient, encounter_org
    FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id WHERE e.id=NEW.encounter_id;
    IF NOT FOUND OR encounter_patient <> NEW.patient_id OR encounter_org <> patient_org THEN
      RAISE EXCEPTION 'Imaging order encounter must belong to the same patient and organization' USING ERRCODE='check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ordered' OR NEW.scheduled_at IS NOT NULL OR NEW.performed_at IS NOT NULL THEN
      RAISE EXCEPTION 'New Imaging orders must start in ordered state' USING ERRCODE='check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.service_request_id IS DISTINCT FROM OLD.service_request_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id THEN
    RAISE EXCEPTION 'Imaging order clinical relationships are immutable after creation' USING ERRCODE='check_violation';
  END IF;
  IF OLD.status IN ('completed','cancelled') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Completed or cancelled Imaging orders are immutable' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status='ordered' AND NEW.status IN ('scheduled','cancelled')) OR
    (OLD.status='scheduled' AND NEW.status IN ('scheduled','in_progress','cancelled')) OR
    (OLD.status='in_progress' AND NEW.status='performed') OR
    (OLD.status='performed' AND NEW.status='completed')
  ) THEN
    RAISE EXCEPTION 'Invalid Imaging order status transition: % to %', OLD.status, NEW.status USING ERRCODE='check_violation';
  END IF;
  IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at AND NOT (
    (OLD.status='ordered' AND NEW.status='scheduled') OR
    (OLD.status='scheduled' AND NEW.status='scheduled')
  ) THEN
    RAISE EXCEPTION 'Scheduling changes require the schedule transition' USING ERRCODE='check_violation';
  END IF;
  IF NEW.performed_at IS DISTINCT FROM OLD.performed_at AND NOT (OLD.status='in_progress' AND NEW.status='performed') THEN
    RAISE EXCEPTION 'Performed time is controlled by the performance transition' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status='completed' AND (
    NOT EXISTS (SELECT 1 FROM hms.imaging_studies ims WHERE ims.imaging_order_id=OLD.id)
    OR EXISTS (
      SELECT 1 FROM hms.imaging_studies ims
      WHERE ims.imaging_order_id=OLD.id
        AND NOT EXISTS (SELECT 1 FROM hms.imaging_reports ir WHERE ir.imaging_study_id=ims.id AND ir.status='verified')
    )
  ) THEN
    RAISE EXCEPTION 'Imaging order cannot complete without a verified report for every study' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status='cancelled' AND EXISTS (
    SELECT 1 FROM hms.imaging_studies ims WHERE ims.imaging_order_id=OLD.id
  ) THEN
    RAISE EXCEPTION 'An Imaging order with a recorded study cannot be cancelled' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_imaging_study_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  patient_org uuid;
  order_patient uuid;
  order_org uuid;
  order_status text;
BEGIN
  SELECT organization_id INTO patient_org FROM hms.patients WHERE id=NEW.patient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imaging study patient was not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF NEW.organization_id IS NULL THEN NEW.organization_id := patient_org; END IF;
  IF NEW.organization_id <> patient_org THEN RAISE EXCEPTION 'Imaging study organization does not match patient' USING ERRCODE='check_violation'; END IF;
  SELECT patient_id, organization_id, status INTO order_patient, order_org, order_status
  FROM hms.imaging_orders WHERE id=NEW.imaging_order_id;
  IF NOT FOUND OR order_patient <> NEW.patient_id OR order_org <> patient_org THEN
    RAISE EXCEPTION 'Imaging study must reference an order for the same patient and organization' USING ERRCODE='check_violation';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'received' OR order_status <> 'performed' THEN
      RAISE EXCEPTION 'A study can be registered only against a performed order' USING ERRCODE='check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.imaging_order_id IS DISTINCT FROM OLD.imaging_order_id OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'Imaging study order and patient are immutable after creation' USING ERRCODE='check_violation';
  END IF;
  IF OLD.status='cancelled' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Cancelled Imaging studies are immutable' USING ERRCODE='check_violation';
  END IF;
  IF OLD.status='reported' AND (
    NEW.status <> 'in_reporting'
    OR (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
  ) THEN
    RAISE EXCEPTION 'A reported Imaging study may only reopen for a versioned report amendment' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status='legacy_unclassified' AND NEW.status IN ('received','in_reporting','cancelled')) OR
    (OLD.status='received' AND NEW.status IN ('in_reporting','cancelled')) OR
    (OLD.status='in_reporting' AND NEW.status IN ('reported','cancelled')) OR
    (OLD.status='reported' AND NEW.status='in_reporting')
  ) THEN
    RAISE EXCEPTION 'Invalid Imaging study status transition: % to %', OLD.status, NEW.status USING ERRCODE='check_violation';
  END IF;
  IF NEW.status IN ('in_reporting','reported') AND order_status NOT IN ('performed','completed') THEN
    RAISE EXCEPTION 'Imaging study reporting requires a performed order' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status='reported' AND NOT EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    WHERE ir.imaging_study_id=NEW.id AND ir.organization_id=NEW.organization_id AND ir.status='verified'
  ) THEN
    RAISE EXCEPTION 'An Imaging study can be reported only after its report is verified' USING ERRCODE='check_violation';
  END IF;
  IF NEW.status='cancelled' AND EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    WHERE ir.imaging_study_id=NEW.id AND ir.organization_id=NEW.organization_id AND ir.status<>'cancelled'
  ) THEN
    RAISE EXCEPTION 'An Imaging study with an active report cannot be cancelled' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_imaging_report_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  patient_org uuid;
  order_patient uuid;
  order_org uuid;
  order_encounter uuid;
  study_patient uuid;
  study_order uuid;
  study_org uuid;
  staff_org uuid;
  version_exists boolean;
BEGIN
  SELECT organization_id INTO patient_org FROM hms.patients WHERE id=NEW.patient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imaging report patient was not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF NEW.organization_id IS NULL THEN NEW.organization_id := patient_org; END IF;
  IF NEW.organization_id <> patient_org THEN RAISE EXCEPTION 'Imaging report organization does not match patient' USING ERRCODE='check_violation'; END IF;

  SELECT patient_id, organization_id, encounter_id INTO order_patient, order_org, order_encounter
  FROM hms.imaging_orders WHERE id=NEW.imaging_order_id;
  IF NOT FOUND OR order_patient <> NEW.patient_id OR order_org <> patient_org THEN
    RAISE EXCEPTION 'Imaging report must reference an order for the same patient and organization' USING ERRCODE='check_violation';
  END IF;
  SELECT patient_id, imaging_order_id, organization_id INTO study_patient, study_order, study_org
  FROM hms.imaging_studies WHERE id=NEW.imaging_study_id;
  IF NOT FOUND OR study_patient <> NEW.patient_id OR study_order <> NEW.imaging_order_id OR study_org <> patient_org THEN
    RAISE EXCEPTION 'Imaging report must reference a study for its exact order, patient, and organization' USING ERRCODE='check_violation';
  END IF;
  IF NEW.encounter_id IS DISTINCT FROM order_encounter THEN
    RAISE EXCEPTION 'Imaging report encounter must match its order encounter' USING ERRCODE='check_violation';
  END IF;
  IF NEW.encounter_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id
    WHERE e.id=NEW.encounter_id AND e.patient_id=NEW.patient_id AND f.organization_id=patient_org
  ) THEN RAISE EXCEPTION 'Imaging report encounter is outside the patient organization' USING ERRCODE='check_violation'; END IF;
  IF NEW.radiologist_staff_id IS NOT NULL THEN
    SELECT organization_id INTO staff_org FROM hms.staff WHERE id=NEW.radiologist_staff_id;
    IF NOT FOUND OR staff_org <> patient_org THEN RAISE EXCEPTION 'Radiologist must belong to the patient organization' USING ERRCODE='check_violation'; END IF;
  END IF;

  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.verified_at IS NOT NULL OR NEW.current_version <> 1 THEN
      RAISE EXCEPTION 'New Imaging reports must start as draft version 1' USING ERRCODE='check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.imaging_order_id IS DISTINCT FROM OLD.imaging_order_id
     OR NEW.imaging_study_id IS DISTINCT FROM OLD.imaging_study_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id THEN
    RAISE EXCEPTION 'Imaging report clinical relationships are immutable after creation' USING ERRCODE='check_violation';
  END IF;
  IF OLD.status='cancelled' THEN RAISE EXCEPTION 'Cancelled Imaging reports are immutable' USING ERRCODE='check_violation'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status='draft' AND NEW.status IN ('preliminary','cancelled')) OR
    (OLD.status='preliminary' AND NEW.status IN ('verified','cancelled')) OR
    (OLD.status='verified' AND NEW.status='amended') OR
    (OLD.status='amended' AND NEW.status IN ('verified','amended'))
  ) THEN
    RAISE EXCEPTION 'Invalid Imaging report status transition: % to %', OLD.status, NEW.status USING ERRCODE='check_violation';
  END IF;
  IF OLD.is_critical AND NOT NEW.is_critical THEN RAISE EXCEPTION 'Critical designation cannot be removed' USING ERRCODE='check_violation'; END IF;
  IF NOT OLD.is_critical AND NEW.is_critical AND OLD.status NOT IN ('draft','preliminary','amended') THEN
    RAISE EXCEPTION 'A finalized report must be amended before it can be marked critical' USING ERRCODE='check_violation';
  END IF;

  IF NEW.status='verified' THEN
    IF NEW.verified_at IS NULL THEN RAISE EXCEPTION 'Verified Imaging reports require a verification timestamp' USING ERRCODE='check_violation'; END IF;
    IF NULLIF(BTRIM(NEW.findings),'') IS NULL OR NULLIF(BTRIM(NEW.impression),'') IS NULL THEN
      RAISE EXCEPTION 'Verified Imaging reports require findings and impression' USING ERRCODE='check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM hms.imaging_orders io WHERE io.id=NEW.imaging_order_id AND io.status IN ('performed','completed')) THEN
      RAISE EXCEPTION 'An Imaging report cannot be verified before its order is performed' USING ERRCODE='check_violation';
    END IF;
    IF NEW.is_critical AND NOT EXISTS (
      SELECT 1 FROM hms.imaging_critical_events ce
      WHERE ce.imaging_report_id=NEW.id AND ce.organization_id=NEW.organization_id
        AND ce.event_type='notification_documented'
    ) THEN RAISE EXCEPTION 'Critical Imaging reports require a documented notification before verification' USING ERRCODE='check_violation'; END IF;
  END IF;

  IF NEW.findings IS DISTINCT FROM OLD.findings
     OR NEW.impression IS DISTINCT FROM OLD.impression
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.radiologist_staff_id IS DISTINCT FROM OLD.radiologist_staff_id THEN
    IF OLD.status IN ('verified','amended') THEN
      SELECT EXISTS (
        SELECT 1 FROM hms.imaging_report_versions v
        WHERE v.imaging_report_id=OLD.id AND v.organization_id=OLD.organization_id
          AND v.version_number=OLD.current_version AND v.status=OLD.status
          AND v.findings IS NOT DISTINCT FROM OLD.findings
          AND v.impression IS NOT DISTINCT FROM OLD.impression
          AND v.metadata IS NOT DISTINCT FROM OLD.metadata
          AND v.radiologist_staff_id IS NOT DISTINCT FROM OLD.radiologist_staff_id
          AND v.correction_reason IS NOT NULL
      ) INTO version_exists;
      IF NOT version_exists OR NEW.status <> 'amended' OR NEW.current_version <> OLD.current_version + 1 THEN
        RAISE EXCEPTION 'Final Imaging report content can change only with a new immutable correction version' USING ERRCODE='check_violation';
      END IF;
    END IF;
  END IF;
  IF OLD.status IN ('verified','amended') AND NEW.status='amended' THEN
    IF NEW.current_version <> OLD.current_version + 1 OR NOT EXISTS (
      SELECT 1 FROM hms.imaging_report_versions v
      WHERE v.imaging_report_id=OLD.id AND v.organization_id=OLD.organization_id
        AND v.version_number=OLD.current_version AND v.status=OLD.status
        AND v.findings IS NOT DISTINCT FROM OLD.findings
        AND v.impression IS NOT DISTINCT FROM OLD.impression
        AND v.issued_at IS NOT DISTINCT FROM OLD.issued_at
        AND v.verified_at IS NOT DISTINCT FROM OLD.verified_at
        AND v.metadata IS NOT DISTINCT FROM OLD.metadata
        AND v.radiologist_staff_id IS NOT DISTINCT FROM OLD.radiologist_staff_id
    ) THEN
      RAISE EXCEPTION 'Report amendment requires an immutable snapshot of the prior version' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF OLD.status NOT IN ('verified','amended') AND NEW.current_version <> OLD.current_version THEN
    RAISE EXCEPTION 'Report version changes require an amendment' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.enforce_imaging_history_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  report_org uuid;
  staff_exists boolean;
BEGIN
  SELECT organization_id INTO report_org FROM hms.imaging_reports WHERE id=NEW.imaging_report_id;
  IF NOT FOUND OR report_org <> NEW.organization_id THEN
    RAISE EXCEPTION 'Imaging history organization does not match report' USING ERRCODE='check_violation';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.id=COALESCE(
      (to_jsonb(NEW)->>'recorded_by_user_id')::uuid,
      (to_jsonb(NEW)->>'changed_by_user_id')::uuid
    ) AND u.status='active' AND s.organization_id=NEW.organization_id
  ) INTO staff_exists;
  IF NOT staff_exists THEN RAISE EXCEPTION 'Imaging history actor must be active staff in the same organization' USING ERRCODE='check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM hms.imaging_reports WHERE id=NEW.imaging_report_id AND is_critical=true)
     AND TG_TABLE_NAME='imaging_critical_events' THEN
    RAISE EXCEPTION 'Critical events require a report marked critical' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hms.reject_imaging_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Imaging clinical history rows are immutable' USING ERRCODE='check_violation';
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_orders'::regclass AND tgname='imaging_orders_workflow_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_orders_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_orders FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_order_workflow()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_studies'::regclass AND tgname='imaging_studies_workflow_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_studies_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_studies FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_study_workflow()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_reports'::regclass AND tgname='imaging_reports_workflow_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_reports_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_reports FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_report_workflow()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_report_versions'::regclass AND tgname='imaging_report_versions_scope_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_report_versions_scope_guard BEFORE INSERT ON hms.imaging_report_versions FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_history_scope()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_report_versions'::regclass AND tgname='imaging_report_versions_immutable_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_report_versions_immutable_guard BEFORE UPDATE OR DELETE ON hms.imaging_report_versions FOR EACH ROW EXECUTE FUNCTION hms.reject_imaging_history_mutation()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_critical_events'::regclass AND tgname='imaging_critical_events_scope_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_critical_events_scope_guard BEFORE INSERT ON hms.imaging_critical_events FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_history_scope()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.imaging_critical_events'::regclass AND tgname='imaging_critical_events_immutable_guard' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER imaging_critical_events_immutable_guard BEFORE UPDATE OR DELETE ON hms.imaging_critical_events FOR EACH ROW EXECUTE FUNCTION hms.reject_imaging_history_mutation()';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS imaging_studies_organization_accession_key
  ON hms.imaging_studies (organization_id, accession_number)
  WHERE accession_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS imaging_studies_study_instance_uid_key
  ON hms.imaging_studies (study_instance_uid)
  WHERE study_instance_uid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS imaging_reports_study_key
  ON hms.imaging_reports (imaging_study_id);
CREATE INDEX IF NOT EXISTS imaging_orders_org_status_schedule_idx
  ON hms.imaging_orders (organization_id, status, scheduled_at, id);
CREATE INDEX IF NOT EXISTS imaging_studies_org_status_date_idx
  ON hms.imaging_studies (organization_id, status, study_date DESC, id);
CREATE INDEX IF NOT EXISTS imaging_reports_org_status_issued_idx
  ON hms.imaging_reports (organization_id, status, issued_at DESC, id);
CREATE INDEX IF NOT EXISTS imaging_report_versions_org_report_version_idx
  ON hms.imaging_report_versions (organization_id, imaging_report_id, version_number DESC);
CREATE INDEX IF NOT EXISTS imaging_critical_events_org_report_time_idx
  ON hms.imaging_critical_events (organization_id, imaging_report_id, occurred_at DESC);

INSERT INTO hms.permissions (code, name, module, description)
VALUES
  ('imaging_orders.schedule', 'Schedule imaging orders', 'imaging', 'Schedule or reschedule an imaging order.'),
  ('imaging_orders.perform', 'Perform imaging orders', 'imaging', 'Start and record performance of an imaging order.'),
  ('imaging_reports.verify', 'Verify imaging reports', 'imaging', 'Verify and finalize a preliminary imaging report.'),
  ('imaging_reports.correct', 'Correct imaging reports', 'imaging', 'Create a versioned correction or amendment to a finalized report.'),
  ('imaging_reports.critical_notify', 'Document critical imaging notification', 'imaging', 'Record manual notification and acknowledgement of a critical finding.')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.permissions
      WHERE code = ANY(ARRAY[
        'imaging_orders.read','imaging_orders.create','imaging_orders.update','imaging_orders.cancel','imaging_orders.schedule','imaging_orders.perform',
        'imaging_studies.read','imaging_studies.create','imaging_studies.update',
        'imaging_reports.read','imaging_reports.create','imaging_reports.update','imaging_reports.verify','imaging_reports.correct','imaging_reports.critical_notify'
      ]::text[]) AND module='imaging') <> 15 THEN
    RAISE EXCEPTION 'Radiology migration stopped: expected exactly 15 Imaging permission catalog entries';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.imaging_orders WHERE organization_id IS NULL OR status NOT IN ('ordered','scheduled','in_progress','performed','completed','cancelled'))
     OR EXISTS (SELECT 1 FROM hms.imaging_studies WHERE organization_id IS NULL OR imaging_order_id IS NULL OR status NOT IN ('legacy_unclassified','received','in_reporting','reported','cancelled'))
     OR EXISTS (SELECT 1 FROM hms.imaging_reports WHERE organization_id IS NULL OR imaging_study_id IS NULL OR status NOT IN ('draft','preliminary','verified','amended','cancelled')) THEN
    RAISE EXCEPTION 'Radiology migration postflight failed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.imaging_reports ir
    LEFT JOIN hms.imaging_studies ims ON ims.id=ir.imaging_study_id
    WHERE ims.id IS NULL OR ims.imaging_order_id<>ir.imaging_order_id OR ims.patient_id<>ir.patient_id
      OR ims.organization_id<>ir.organization_id
  ) THEN RAISE EXCEPTION 'Radiology migration postflight found report/study linkage mismatch'; END IF;
END;
$$;

COMMIT;
