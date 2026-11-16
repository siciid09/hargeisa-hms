--
-- PostgreSQL database dump
--

\restrict C7hMNRilR6uAqAKLccCRrqxbYCq6w7TgZl8n6MTdJug4fgVCIi4BNcrjl824PBk

-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.11

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: hms; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA hms;


--
-- Name: billing_assert_price_list_update(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_assert_price_list_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE item record;
BEGIN
  IF OLD.effective_from IS NOT NULL AND OLD.effective_from <= CURRENT_DATE THEN
    IF NEW.effective_from IS DISTINCT FROM OLD.effective_from
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR (OLD.effective_to IS NOT NULL AND NEW.effective_to IS DISTINCT FROM OLD.effective_to
           AND (NEW.effective_to IS NULL OR NEW.effective_to > OLD.effective_to)) THEN
      RAISE EXCEPTION 'Effective pricing history cannot be extended or repriced';
    END IF;
  END IF;
  IF NOT NEW.active THEN RETURN NEW; END IF;
  FOR item IN SELECT charge_id FROM hms.price_list_items WHERE price_list_id = NEW.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organization_id::text || ':' || item.charge_id::text || ':' || NEW.currency::text, 0));
    IF EXISTS (
      SELECT 1 FROM hms.price_list_items other_item
      JOIN hms.price_lists other_list ON other_list.id = other_item.price_list_id
      WHERE other_item.charge_id = item.charge_id
        AND other_list.organization_id = NEW.organization_id
        AND other_list.currency = NEW.currency
        AND other_list.active
        AND other_list.id <> NEW.id
        AND (other_list.effective_to IS NULL OR NEW.effective_from IS NULL OR other_list.effective_to >= NEW.effective_from)
        AND (NEW.effective_to IS NULL OR other_list.effective_from IS NULL OR NEW.effective_to >= other_list.effective_from)
    ) THEN
      RAISE EXCEPTION 'Overlapping active prices are not allowed for the same service and currency';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;


--
-- Name: billing_assert_price_scope_and_overlap(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_assert_price_scope_and_overlap() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  list_org uuid;
  service_org uuid;
  list_currency character(3);
  list_start date;
  list_end date;
  list_active boolean;
BEGIN
  SELECT organization_id, currency, effective_from, effective_to, active
    INTO list_org, list_currency, list_start, list_end, list_active
  FROM hms.price_lists WHERE id = NEW.price_list_id FOR SHARE;
  SELECT organization_id INTO service_org FROM hms.charge_catalog WHERE id = NEW.charge_id FOR SHARE;
  IF list_org IS NULL OR service_org IS NULL OR list_org <> service_org OR NEW.organization_id <> list_org THEN
    RAISE EXCEPTION 'Price list, service and organization must match';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(list_org::text || ':' || NEW.charge_id::text || ':' || list_currency::text, 0));
  IF list_active AND EXISTS (
    SELECT 1 FROM hms.price_list_items other_item
    JOIN hms.price_lists other_list ON other_list.id = other_item.price_list_id
    WHERE other_item.charge_id = NEW.charge_id
      AND other_list.organization_id = list_org
      AND other_list.currency = list_currency
      AND other_list.active
      AND other_list.id <> NEW.price_list_id
      AND (other_list.effective_to IS NULL OR list_start IS NULL OR other_list.effective_to >= list_start)
      AND (list_end IS NULL OR other_list.effective_from IS NULL OR list_end >= other_list.effective_from)
  ) THEN
    RAISE EXCEPTION 'Overlapping active prices are not allowed for the same service and currency';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_allocation_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_allocation_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Payment allocations are immutable; use a payment reversal or refund workflow';
END;
$$;


--
-- Name: billing_guard_charge_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_charge_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.billing_workflow', true);
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Charges cannot be deleted; use reverse action'; END IF;
  IF coalesce(workflow,'') NOT IN ('reserve_charge','issue_invoice','release_charge','reverse_charge','correct_invoice') THEN
    RAISE EXCEPTION 'Charges are immutable except for controlled billing workflow';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_discount_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_discount_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Discount history cannot be deleted'; END IF;
  IF OLD.status <> 'requested' OR coalesce(current_setting('hms.billing_workflow', true),'') NOT IN ('approve_discount','reject_discount') THEN
    RAISE EXCEPTION 'Discount requests can only be approved or rejected through workflow actions';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_invoice_item_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_invoice_item_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE invoice_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO invoice_status FROM hms.invoices WHERE id = OLD.invoice_id;
  ELSE
    SELECT status INTO invoice_status FROM hms.invoices WHERE id = NEW.invoice_id;
  END IF;
  IF invoice_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Invoice items are immutable after issue';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_invoice_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_invoice_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.billing_workflow', true);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Billing invoices are retained; use a workflow action';
  END IF;

  IF OLD.status = 'draft' THEN
    IF workflow = 'issue_invoice' AND NOT (
      NEW.status = 'issued' AND NEW.issued_by_user_id IS NOT NULL
      AND NEW.finalized_by IS NOT NULL AND NEW.finalized_at IS NOT NULL
    ) THEN RAISE EXCEPTION 'Invoice issue must use the issue workflow'; END IF;
    IF workflow = 'cancel_invoice' AND NOT (
      NEW.status = 'cancelled' AND NEW.cancelled_at IS NOT NULL
      AND NEW.cancelled_by_user_id IS NOT NULL
      AND length(btrim(coalesce(NEW.cancellation_reason,''))) > 0
    ) THEN RAISE EXCEPTION 'Invoice cancellation must use the cancel workflow'; END IF;
    IF NEW.status = 'issued' AND workflow IS DISTINCT FROM 'issue_invoice' THEN
      RAISE EXCEPTION 'Invoice issue must use the issue workflow';
    ELSIF NEW.status = 'cancelled' AND workflow IS DISTINCT FROM 'cancel_invoice' THEN
      RAISE EXCEPTION 'Invoice cancellation must use the cancel workflow';
    ELSIF NEW.status NOT IN ('draft','issued','cancelled') THEN
      RAISE EXCEPTION 'Invalid invoice transition from draft';
    END IF;
  ELSE
    IF workflow = 'allocate_payment' AND NOT (
      OLD.status IN ('issued','partially_paid')
      AND NEW.status IN ('partially_paid','paid')
    ) THEN RAISE EXCEPTION 'Only an issued invoice can receive a payment allocation'; END IF;
    IF workflow = 'void_invoice' AND NOT (
      OLD.status = 'issued' AND NEW.status = 'void'
    ) THEN RAISE EXCEPTION 'Only an unpaid issued invoice can be voided'; END IF;
    IF workflow = 'correct_invoice' AND NOT (
      OLD.status = 'issued' AND NEW.status = 'void'
    ) THEN RAISE EXCEPTION 'Only an unpaid issued invoice can be corrected'; END IF;
    IF workflow = 'process_refund' AND NOT (
      OLD.status IN ('paid','partially_paid')
      AND NEW.status IN ('issued','partially_paid')
    ) THEN RAISE EXCEPTION 'Refund can only reduce a paid invoice'; END IF;
    IF workflow NOT IN ('allocate_payment','void_invoice','correct_invoice','process_refund') OR workflow IS NULL THEN
      RAISE EXCEPTION 'Issued financial history can only change through a controlled workflow';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_payment_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_payment_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Payments cannot be deleted; use reverse/refund actions'; END IF;
  IF current_setting('hms.billing_workflow', true) IS DISTINCT FROM 'reverse_payment'
     OR OLD.status <> 'completed' OR NEW.status <> 'reversed'
     OR NEW.amount <> OLD.amount OR NEW.currency <> OLD.currency
     OR NEW.payment_number <> OLD.payment_number OR NEW.reversed_by_user_id IS NULL THEN
    RAISE EXCEPTION 'Payments are immutable except for controlled reversal';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_price_item_history(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_price_item_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE starts date;
BEGIN
  SELECT effective_from INTO starts FROM hms.price_lists WHERE id = OLD.price_list_id;
  IF starts IS NOT NULL AND starts <= CURRENT_DATE THEN
    RAISE EXCEPTION 'Effective pricing history is immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_guard_refund_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_guard_refund_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Refund history cannot be deleted'; END IF;
  IF coalesce(current_setting('hms.billing_workflow', true),'') NOT IN ('approve_refund','reject_refund','process_refund') THEN
    RAISE EXCEPTION 'Refunds can only change through a controlled workflow';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: billing_set_refund_updated_at(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.billing_set_refund_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;


--
-- Name: enforce_goods_receipt_supplier_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_goods_receipt_supplier_scope() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE
  receipt_organization uuid;
  supplier_organization uuid;
  supplier_status text;
  po_organization uuid;
  po_supplier uuid;
BEGIN
  SELECT f.organization_id INTO receipt_organization
  FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id
  WHERE il.id=NEW.inventory_location_id;
  IF receipt_organization IS NULL THEN RETURN NEW; END IF;
  IF NEW.purchase_order_id IS NOT NULL THEN
    SELECT organization_id, supplier_id INTO po_organization, po_supplier
    FROM hms.purchase_orders WHERE id=NEW.purchase_order_id;
    IF po_organization IS NOT NULL AND (
      po_organization <> receipt_organization
      OR (NEW.supplier_id IS NOT NULL AND po_supplier <> NEW.supplier_id)
    ) THEN
      RAISE EXCEPTION 'Goods receipt Supplier and organization must match the purchase order.'
        USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_purchase_order_check';
    END IF;
  END IF;
  IF NEW.supplier_id IS NULL THEN RETURN NEW; END IF;
  SELECT organization_id, status INTO supplier_organization, supplier_status
  FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF supplier_organization IS NULL THEN RETURN NEW; END IF;
  IF receipt_organization <> supplier_organization THEN
    RAISE EXCEPTION 'Supplier must belong to the goods receipt organization.'
      USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_tenant_check';
  END IF;
  IF (TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) AND supplier_status <> 'active' THEN
    RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new goods receipts.'
      USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_active_check';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_imaging_history_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_imaging_history_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: enforce_imaging_order_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_imaging_order_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: enforce_imaging_report_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_imaging_report_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: enforce_imaging_study_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_imaging_study_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: enforce_inventory_batch_supplier_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_inventory_batch_supplier_scope() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE
  item_organization uuid;
  supplier_organization uuid;
  supplier_status text;
BEGIN
  IF NEW.supplier_id IS NULL THEN RETURN NEW; END IF;
  SELECT organization_id INTO item_organization FROM hms.inventory_items WHERE id=NEW.item_id;
  SELECT organization_id, status INTO supplier_organization, supplier_status FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF item_organization IS NULL OR supplier_organization IS NULL THEN RETURN NEW; END IF;
  IF item_organization <> supplier_organization THEN
    RAISE EXCEPTION 'Supplier must belong to the inventory item organization.' USING ERRCODE='23514', CONSTRAINT='inventory_batches_supplier_tenant_check';
  END IF;
  IF (TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) AND supplier_status <> 'active' THEN
    RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new inventory batches.' USING ERRCODE='23514', CONSTRAINT='inventory_batches_supplier_active_check';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_lab_order_item_organization(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_lab_order_item_organization() RETURNS trigger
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


--
-- Name: enforce_nursing_history_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_nursing_history_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  parent_id uuid;
  record_org uuid;
  staff_id_value uuid;
BEGIN
  parent_id := COALESCE(
    NULLIF(row_data->>'assessment_id','')::uuid,
    NULLIF(row_data->>'observation_id','')::uuid,
    NULLIF(row_data->>'care_plan_id','')::uuid,
    NULLIF(row_data->>'goal_id','')::uuid,
    NULLIF(row_data->>'medication_administration_id','')::uuid,
    NULLIF(row_data->>'entry_id','')::uuid,
    NULLIF(row_data->>'wound_record_id','')::uuid
  );
  CASE TG_TABLE_NAME
    WHEN 'nursing_assessment_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.nursing_assessments x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'nursing_observation_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.observations x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'care_plan_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.care_plans x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'care_plan_goal_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.care_plan_goals g JOIN hms.care_plans x ON x.id=g.care_plan_id JOIN hms.patients p ON p.id=x.patient_id WHERE g.id=parent_id;
    WHEN 'medication_administration_revisions' THEN
      SELECT p.organization_id INTO record_org FROM hms.medication_administrations x JOIN hms.patients p ON p.id=x.patient_id WHERE x.id=parent_id;
    WHEN 'nursing_fluid_entry_revisions' THEN
      SELECT x.organization_id INTO record_org FROM hms.nursing_fluid_entries x WHERE x.id=parent_id;
    WHEN 'nursing_wound_revisions' THEN
      SELECT x.organization_id INTO record_org FROM hms.nursing_wound_records x WHERE x.id=parent_id;
  END CASE;
  IF record_org IS NULL THEN RAISE EXCEPTION 'Nursing history parent does not exist' USING ERRCODE='foreign_key_violation'; END IF;
  staff_id_value := COALESCE(NULLIF(row_data->>'changed_by_staff_id','')::uuid,NULLIF(row_data->>'actor_staff_id','')::uuid);
  IF staff_id_value IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=staff_id_value AND s.organization_id=record_org
  ) THEN
    RAISE EXCEPTION 'Nursing history actor is outside record organization' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_nursing_intervention_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_nursing_intervention_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  plan_org uuid;
BEGIN
  SELECT p.organization_id INTO plan_org
  FROM hms.care_plans cp JOIN hms.patients p ON p.id=cp.patient_id
  WHERE cp.id=NEW.care_plan_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nursing care plan does not exist' USING ERRCODE='foreign_key_violation'; END IF;
  IF NEW.assigned_to_staff_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=NEW.assigned_to_staff_id AND s.organization_id=plan_org
  ) THEN
    RAISE EXCEPTION 'Nursing intervention assignee is outside care plan organization' USING ERRCODE='check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM hms.staff s WHERE s.id=NEW.created_by_staff_id AND s.organization_id=plan_org
  ) THEN
    RAISE EXCEPTION 'Nursing intervention creator is outside care plan organization' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_nursing_record_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_nursing_record_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  record jsonb := to_jsonb(NEW);
  patient_id_value uuid := NULLIF(record->>'patient_id','')::uuid;
  encounter_id_value uuid := NULLIF(record->>'encounter_id','')::uuid;
  admission_id_value uuid := NULLIF(record->>'admission_id','')::uuid;
  requested_service_id_value uuid := NULLIF(record->>'requested_service_id','')::uuid;
  organization_id_value uuid := NULLIF(record->>'organization_id','')::uuid;
  patient_org uuid;
  encounter_patient uuid;
  encounter_org uuid;
  admission_patient uuid;
  admission_encounter uuid;
  service_patient uuid;
  service_org uuid;
  service_encounter uuid;
  staff_key text;
  staff_value uuid;
BEGIN
  SELECT p.organization_id INTO patient_org FROM hms.patients p WHERE p.id=patient_id_value;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nursing patient not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF organization_id_value IS NOT NULL AND organization_id_value <> patient_org THEN
    RAISE EXCEPTION 'Nursing organization does not match patient' USING ERRCODE='check_violation';
  END IF;
  IF encounter_id_value IS NOT NULL THEN
    SELECT e.patient_id, f.organization_id INTO encounter_patient, encounter_org
    FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id
    WHERE e.id=encounter_id_value;
    IF NOT FOUND OR encounter_patient <> patient_id_value OR encounter_org <> patient_org THEN
      RAISE EXCEPTION 'Nursing encounter does not match patient organization' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF admission_id_value IS NOT NULL THEN
    SELECT a.patient_id, a.encounter_id INTO admission_patient, admission_encounter
    FROM hms.admissions a WHERE a.id=admission_id_value;
    IF NOT FOUND OR admission_patient <> patient_id_value
       OR (encounter_id_value IS NOT NULL AND admission_encounter <> encounter_id_value) THEN
      RAISE EXCEPTION 'Nursing admission does not match patient and encounter' USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF requested_service_id_value IS NOT NULL THEN
    SELECT sr.patient_id, f.organization_id, sr.encounter_id
      INTO service_patient, service_org, service_encounter
    FROM hms.service_requests sr
    JOIN hms.facilities f ON f.id=sr.facility_id
    WHERE sr.id=requested_service_id_value;
    IF NOT FOUND OR service_patient <> patient_id_value OR service_org <> patient_org
       OR (service_encounter IS NOT NULL AND service_encounter <> encounter_id_value) THEN
      RAISE EXCEPTION 'Nursing observation service request does not match patient organization' USING ERRCODE='check_violation';
    END IF;
  END IF;

  FOREACH staff_key IN ARRAY ARRAY[
    'assessed_by_staff_id','created_by_staff_id','assigned_to_staff_id',
    'recorded_by','recorded_by_staff_id','author_staff_id','owner_staff_id',
    'administered_by_staff_id','from_staff_id','to_staff_id','assessed_by_staff_id'
  ] LOOP
    staff_value := NULLIF(record->>staff_key,'')::uuid;
    IF staff_value IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM hms.staff s WHERE s.id=staff_value AND s.organization_id=patient_org
    ) THEN
      RAISE EXCEPTION 'Nursing staff relationship is outside patient organization' USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_nursing_task_event_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_nursing_task_event_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  task_org uuid;
  staff_id_value uuid;
BEGIN
  SELECT p.organization_id INTO task_org
  FROM hms.nursing_tasks nt JOIN hms.patients p ON p.id=nt.patient_id
  WHERE nt.id=NEW.task_id;
  IF NOT FOUND OR task_org <> NEW.organization_id THEN
    RAISE EXCEPTION 'Nursing task event organization does not match task' USING ERRCODE='check_violation';
  END IF;
  FOREACH staff_id_value IN ARRAY ARRAY[NEW.actor_staff_id,NEW.previous_assignee_staff_id,NEW.next_assignee_staff_id] LOOP
    IF staff_id_value IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM hms.staff s WHERE s.id=staff_id_value AND s.organization_id=task_org
    ) THEN
      RAISE EXCEPTION 'Nursing task event staff is outside task organization' USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_purchase_order_supplier_scope(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.enforce_purchase_order_supplier_scope() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE
  supplier_organization uuid;
  supplier_status text;
BEGIN
  SELECT organization_id, status INTO supplier_organization, supplier_status FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF supplier_organization IS NULL THEN RETURN NEW; END IF;
  IF supplier_organization <> NEW.organization_id THEN
    RAISE EXCEPTION 'Supplier must belong to the purchase order organization.' USING ERRCODE='23514', CONSTRAINT='purchase_orders_supplier_tenant_fkey';
  END IF;
  IF (TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) AND supplier_status <> 'active' THEN
    RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new purchase orders.' USING ERRCODE='23514', CONSTRAINT='purchase_orders_supplier_active_check';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: guard_expense_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.guard_expense_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  workflow_action text;
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Expense records cannot be deleted; use a controlled workflow action';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.expense_number IS DISTINCT FROM OLD.expense_number
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Expense identity and creator fields are immutable';
  END IF;

  IF NEW.status=OLD.status THEN
    IF ROW(NEW.facility_id,NEW.department_id,NEW.category,NEW.description,
           NEW.supplier_id,NEW.currency,NEW.amount,NEW.expense_date,
           NEW.payment_method,NEW.reference_number,NEW.metadata,
           NEW.corrected_from_expense_id,NEW.correction_reason)
       IS DISTINCT FROM
       ROW(OLD.facility_id,OLD.department_id,OLD.category,OLD.description,
           OLD.supplier_id,OLD.currency,OLD.amount,OLD.expense_date,
           OLD.payment_method,OLD.reference_number,OLD.metadata,
           OLD.corrected_from_expense_id,OLD.correction_reason)
       AND OLD.status<>'draft' THEN
      RAISE EXCEPTION 'Only draft Expense details may be edited';
    END IF;
    IF ROW(NEW.submitted_by,NEW.submitted_at,NEW.approved_by,NEW.approved_at,
           NEW.rejected_by,NEW.rejected_at,NEW.rejection_reason,
           NEW.cancelled_by,NEW.cancelled_at,NEW.cancellation_reason,
           NEW.paid_by,NEW.paid_at,NEW.paid_via,NEW.paid_reference,
           NEW.voided_by,NEW.voided_at,NEW.void_reason)
       IS DISTINCT FROM
       ROW(OLD.submitted_by,OLD.submitted_at,OLD.approved_by,OLD.approved_at,
           OLD.rejected_by,OLD.rejected_at,OLD.rejection_reason,
           OLD.cancelled_by,OLD.cancelled_at,OLD.cancellation_reason,
           OLD.paid_by,OLD.paid_at,OLD.paid_via,OLD.paid_reference,
           OLD.voided_by,OLD.voided_at,OLD.void_reason) THEN
      RAISE EXCEPTION 'Expense workflow fields may only change through an action';
    END IF;
  ELSE
    workflow_action := current_setting('hms.expense_action',true);
    IF NOT (
      (OLD.status='draft' AND NEW.status='submitted' AND workflow_action='submit')
      OR (OLD.status='submitted' AND NEW.status='approved' AND workflow_action='approve')
      OR (OLD.status='submitted' AND NEW.status='rejected' AND workflow_action='reject')
      OR (OLD.status IN ('draft','submitted') AND NEW.status='cancelled' AND workflow_action='cancel')
      OR (OLD.status='approved' AND NEW.status='paid' AND workflow_action='pay')
      OR (OLD.status IN ('approved','paid') AND NEW.status='voided' AND workflow_action IN ('void','correct'))
    ) THEN
      RAISE EXCEPTION 'Invalid Expense workflow transition';
    END IF;
    IF ROW(NEW.facility_id,NEW.department_id,NEW.category,NEW.description,
           NEW.supplier_id,NEW.currency,NEW.amount,NEW.expense_date,
           NEW.payment_method,NEW.reference_number,NEW.metadata,
           NEW.corrected_from_expense_id,NEW.correction_reason)
       IS DISTINCT FROM
       ROW(OLD.facility_id,OLD.department_id,OLD.category,OLD.description,
           OLD.supplier_id,OLD.currency,OLD.amount,OLD.expense_date,
           OLD.payment_method,OLD.reference_number,OLD.metadata,
           OLD.corrected_from_expense_id,OLD.correction_reason) THEN
      RAISE EXCEPTION 'Workflow actions cannot overwrite Expense details';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: insurance_guard_actor(uuid, uuid); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_actor(actor_id uuid, p_organization_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM hms.staff s JOIN hms.app_users u ON u.id=s.user_id
    WHERE s.user_id=actor_id AND s.organization_id=p_organization_id AND u.status='active'
  )
$$;


--
-- Name: insurance_guard_claim_item_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_claim_item_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.insurance_workflow',true); parent_status text;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Insurance claim items are retained'; END IF;
  IF TG_OP='INSERT' THEN
    SELECT status INTO parent_status FROM hms.claims WHERE organization_id=NEW.organization_id AND id=NEW.claim_id;
    IF parent_status IS DISTINCT FROM 'draft' OR NEW.status<>'draft' THEN RAISE EXCEPTION 'Claim lines can only be added to draft claims'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.claim_id IS DISTINCT FROM OLD.claim_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
     OR NEW.invoice_item_id IS DISTINCT FROM OLD.invoice_item_id OR NEW.encounter_charge_id IS DISTINCT FROM OLD.encounter_charge_id
     OR NEW.service_date IS DISTINCT FROM OLD.service_date OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.billed_amount IS DISTINCT FROM OLD.billed_amount
     OR NEW.submitted_amount IS DISTINCT FROM OLD.submitted_amount THEN
    RAISE EXCEPTION 'Claim line source and billed values are immutable';
  END IF;
  SELECT status INTO parent_status FROM hms.claims WHERE organization_id=NEW.organization_id AND id=NEW.claim_id;
  IF workflow='claim_submit' AND (OLD.status<>'draft' OR NEW.status<>'submitted' OR parent_status<>'submitted') THEN RAISE EXCEPTION 'Invalid claim line submission';
  ELSIF workflow='claim_accept' AND (OLD.status<>'submitted' OR NEW.status<>'accepted' OR parent_status<>'accepted') THEN RAISE EXCEPTION 'Invalid claim line acceptance';
  ELSIF workflow='claim_approve' AND (OLD.status NOT IN ('submitted','accepted') OR NEW.status NOT IN ('approved','partially_approved') OR parent_status NOT IN ('approved','partially_approved')) THEN RAISE EXCEPTION 'Invalid claim line approval';
  ELSIF workflow='claim_reject' AND (OLD.status NOT IN ('submitted','accepted') OR NEW.status<>'rejected' OR parent_status<>'rejected') THEN RAISE EXCEPTION 'Invalid claim line rejection';
  ELSIF workflow='claim_cancel' AND (OLD.status<>'draft' OR NEW.status<>'cancelled' OR parent_status<>'cancelled') THEN RAISE EXCEPTION 'Invalid claim line cancellation';
  ELSIF workflow NOT IN ('claim_submit','claim_accept','claim_approve','claim_reject','claim_cancel') OR workflow IS NULL THEN
    RAISE EXCEPTION 'Claim line updates require an explicit Insurance workflow action';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: insurance_guard_claim_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_claim_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.insurance_workflow',true);
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Insurance claims are retained; cancel draft claims instead'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'draft' OR NEW.created_by_user_id IS NULL OR NEW.claimed_amount<=0
       OR coalesce(NEW.submitted_amount,0)<>0
       OR NOT hms.insurance_guard_actor(NEW.created_by_user_id,NEW.organization_id) THEN
      RAISE EXCEPTION 'Claims must be positive-value drafts created by organization staff';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id
     OR NEW.coverage_id IS DISTINCT FROM OLD.coverage_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
     OR NEW.claim_number IS DISTINCT FROM OLD.claim_number OR NEW.claim_date IS DISTINCT FROM OLD.claim_date
     OR NEW.claimed_amount IS DISTINCT FROM OLD.claimed_amount THEN
    RAISE EXCEPTION 'Claim source identity and billed amount are immutable';
  END IF;
  IF NEW.updated_by_user_id IS NULL OR NOT hms.insurance_guard_actor(NEW.updated_by_user_id,NEW.organization_id) THEN
    RAISE EXCEPTION 'Claim updater must be authenticated organization staff';
  END IF;
  IF workflow='claim_update_draft' THEN
    IF OLD.status<>'draft' OR NEW.status<>'draft' OR NEW.notes IS NOT DISTINCT FROM OLD.notes THEN
      RAISE EXCEPTION 'Only draft notes may be updated';
    END IF;
  ELSIF workflow='claim_submit' THEN
    IF OLD.status<>'draft' OR NEW.status<>'submitted' OR NEW.submitted_amount<>NEW.claimed_amount
       OR NEW.submitted_at IS NULL OR NEW.submitted_by_user_id IS DISTINCT FROM NEW.updated_by_user_id
       OR NOT hms.insurance_guard_actor(NEW.submitted_by_user_id,NEW.organization_id) THEN RAISE EXCEPTION 'Invalid claim submission'; END IF;
  ELSIF workflow='claim_accept' THEN
    IF OLD.status<>'submitted' OR NEW.status<>'accepted' OR NEW.accepted_at IS NULL
       OR NEW.accepted_by_user_id IS DISTINCT FROM NEW.updated_by_user_id
       OR NOT hms.insurance_guard_actor(NEW.accepted_by_user_id,NEW.organization_id) THEN RAISE EXCEPTION 'Invalid claim acceptance'; END IF;
  ELSIF workflow='claim_approve' THEN
    IF OLD.status NOT IN ('submitted','accepted') OR NEW.status NOT IN ('approved','partially_approved')
       OR NEW.approved_amount IS NULL OR coalesce(NEW.approved_amount,0)+coalesce(NEW.rejected_amount,0)<>NEW.claimed_amount
       OR NEW.approved_by_user_id IS DISTINCT FROM NEW.updated_by_user_id OR NEW.approved_at IS NULL
       OR NOT hms.insurance_guard_actor(NEW.approved_by_user_id,NEW.organization_id) THEN RAISE EXCEPTION 'Invalid claim approval'; END IF;
  ELSIF workflow='claim_reject' THEN
    IF OLD.status NOT IN ('submitted','accepted') OR NEW.status<>'rejected'
       OR NEW.approved_amount<>0 OR NEW.rejected_amount<>NEW.claimed_amount
       OR length(btrim(coalesce(NEW.rejection_reason,'')))=0 OR NEW.rejected_by_user_id IS DISTINCT FROM NEW.updated_by_user_id
       OR NOT hms.insurance_guard_actor(NEW.rejected_by_user_id,NEW.organization_id) THEN RAISE EXCEPTION 'Invalid claim rejection'; END IF;
  ELSIF workflow='claim_cancel' THEN
    IF OLD.status<>'draft' OR NEW.status<>'cancelled'
       OR length(btrim(coalesce(NEW.cancelled_reason,'')))=0 OR NEW.cancelled_by_user_id IS DISTINCT FROM NEW.updated_by_user_id
       OR NOT hms.insurance_guard_actor(NEW.cancelled_by_user_id,NEW.organization_id) THEN RAISE EXCEPTION 'Invalid claim cancellation'; END IF;
  ELSE
    RAISE EXCEPTION 'Claim updates require an explicit Insurance workflow action';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: insurance_guard_eligibility_immutable(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_eligibility_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN RAISE EXCEPTION 'Eligibility history is append-only; add a new manual check to correct it'; END IF;
  IF NEW.source<>'manual' OR NOT hms.insurance_guard_actor(NEW.checked_by_user_id,NEW.organization_id) THEN
    RAISE EXCEPTION 'Eligibility checks must be manual and attributed to organization staff';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: insurance_guard_policy_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_policy_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.insurance_workflow',true); provider_active boolean;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Patient policies are retained; use an explicit lifecycle action'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'active' OR NEW.created_by_user_id IS NULL OR NEW.updated_by_user_id IS NULL
       OR NOT hms.insurance_guard_actor(NEW.created_by_user_id,NEW.organization_id)
       OR NOT hms.insurance_guard_actor(NEW.updated_by_user_id,NEW.organization_id) THEN
      RAISE EXCEPTION 'New policies must be active and attributed to organization staff';
    END IF;
    SELECT active INTO provider_active FROM hms.payers WHERE id=NEW.payer_id AND organization_id=NEW.organization_id;
    IF provider_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'A policy requires an active provider in the same organization'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.payer_id IS DISTINCT FROM OLD.payer_id THEN
    RAISE EXCEPTION 'Policy organization, patient and provider are immutable';
  END IF;
  IF NEW.updated_by_user_id IS NULL OR NOT hms.insurance_guard_actor(NEW.updated_by_user_id,NEW.organization_id) THEN
    RAISE EXCEPTION 'Policy updater must be authenticated organization staff';
  END IF;
  IF workflow='policy_update' THEN
    IF NEW.status IS DISTINCT FROM OLD.status OR OLD.status NOT IN ('active','inactive')
       OR EXISTS (SELECT 1 FROM hms.claims c WHERE c.organization_id=OLD.organization_id AND c.coverage_id=OLD.id) THEN
      RAISE EXCEPTION 'Policy update is allowed only before a claim references its history';
    END IF;
  ELSIF workflow='policy_activate' THEN
    IF OLD.status<>'inactive' OR NEW.status<>'active' THEN RAISE EXCEPTION 'Invalid policy activation'; END IF;
    SELECT active INTO provider_active FROM hms.payers WHERE id=OLD.payer_id AND organization_id=OLD.organization_id;
    IF provider_active IS DISTINCT FROM true OR (NEW.valid_from IS NOT NULL AND NEW.valid_from>CURRENT_DATE) OR (NEW.valid_to IS NOT NULL AND NEW.valid_to<CURRENT_DATE) THEN
      RAISE EXCEPTION 'Only a current policy with an active provider can be activated';
    END IF;
  ELSIF workflow='policy_deactivate' THEN
    IF OLD.status<>'active' OR NEW.status<>'inactive' THEN RAISE EXCEPTION 'Invalid policy deactivation'; END IF;
  ELSIF workflow='policy_cancel' THEN
    IF OLD.status NOT IN ('active','inactive') OR NEW.status<>'cancelled' THEN RAISE EXCEPTION 'Invalid policy cancellation'; END IF;
  ELSE
    RAISE EXCEPTION 'Policy updates require an explicit Insurance workflow action';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: insurance_guard_provider_workflow(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.insurance_guard_provider_workflow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE workflow text := current_setting('hms.insurance_workflow',true);
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Insurance providers are retained; deactivate providers instead'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.created_by_user_id IS NULL OR NEW.updated_by_user_id IS NULL
       OR NOT hms.insurance_guard_actor(NEW.created_by_user_id,NEW.organization_id)
       OR NOT hms.insurance_guard_actor(NEW.updated_by_user_id,NEW.organization_id) THEN
      RAISE EXCEPTION 'Provider actors must be authenticated organization staff';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Provider identity and organization are immutable';
  END IF;
  IF workflow NOT IN ('provider_update','provider_activate','provider_deactivate') OR workflow IS NULL THEN
    RAISE EXCEPTION 'Provider updates require an explicit Insurance workflow action';
  END IF;
  IF workflow='provider_activate' AND (OLD.active OR NOT NEW.active) THEN RAISE EXCEPTION 'Invalid provider activation'; END IF;
  IF workflow='provider_deactivate' AND (NOT OLD.active OR NEW.active) THEN RAISE EXCEPTION 'Invalid provider deactivation'; END IF;
  IF workflow='provider_update' AND NEW.active IS DISTINCT FROM OLD.active THEN RAISE EXCEPTION 'Provider status requires activation or deactivation'; END IF;
  IF NEW.updated_by_user_id IS NULL OR NOT hms.insurance_guard_actor(NEW.updated_by_user_id,NEW.organization_id) THEN
    RAISE EXCEPTION 'Provider updater must be authenticated organization staff';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: next_procurement_document_number(uuid, text); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.next_procurement_document_number(p_organization_id uuid, p_document_type text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE
  period_value text := to_char(clock_timestamp(), 'YYYYMM');
  next_value bigint;
BEGIN
  IF p_document_type NOT IN ('PO','GR') THEN
    RAISE EXCEPTION 'Unsupported Procurement document type.' USING ERRCODE='22023';
  END IF;
  INSERT INTO hms.procurement_document_counters(organization_id,document_type,period,last_value)
  VALUES(p_organization_id,p_document_type,period_value,1)
  ON CONFLICT (organization_id,document_type,period)
  DO UPDATE SET last_value=hms.procurement_document_counters.last_value+1
  RETURNING last_value INTO next_value;
  RETURN p_document_type || '-' || period_value || '-' || lpad(next_value::text,6,'0');
END;
$$;


--
-- Name: prevent_expense_event_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.prevent_expense_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Expense history events are append-only';
END;
$$;


--
-- Name: procurement_recalculate_purchase_order(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_recalculate_purchase_order() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE target_po uuid;
BEGIN
  target_po:=CASE WHEN TG_OP='DELETE' THEN OLD.purchase_order_id ELSE NEW.purchase_order_id END;
  UPDATE hms.purchase_orders po SET
    subtotal=coalesce(x.subtotal,0),discount_amount=coalesce(x.discount_amount,0),
    tax_amount=coalesce(x.tax_amount,0),total_amount=coalesce(x.total_amount,0),updated_at=now()
  FROM (
    SELECT coalesce(sum(round(quantity*unit_cost,2)),0) subtotal,
      coalesce(sum(discount_amount),0) discount_amount,coalesce(sum(tax_amount),0) tax_amount,
      coalesce(sum(line_total),0) total_amount
    FROM hms.purchase_order_items WHERE purchase_order_id=target_po
  ) x WHERE po.id=target_po;
  RETURN NULL;
END;
$$;


--
-- Name: procurement_set_updated_at(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
BEGIN NEW.updated_at:=now(); RETURN NEW; END; $$;


--
-- Name: procurement_validate_goods_receipt(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_validate_goods_receipt() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE po hms.purchase_orders%ROWTYPE; location_facility uuid; location_org uuid;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status<>'draft' THEN RAISE EXCEPTION 'Only a draft Goods Receipt can be deleted.' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO po FROM hms.purchase_orders WHERE id=NEW.purchase_order_id FOR UPDATE;
  IF po.id IS NULL OR po.organization_id IS DISTINCT FROM NEW.organization_id OR po.supplier_id IS DISTINCT FROM NEW.supplier_id THEN
    RAISE EXCEPTION 'Goods Receipt organization and Supplier must match its Purchase Order.' USING ERRCODE='23514';
  END IF;
  SELECT il.facility_id,f.organization_id INTO location_facility,location_org
    FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id
    WHERE il.id=NEW.inventory_location_id AND il.active=true;
  IF location_org IS DISTINCT FROM NEW.organization_id OR location_facility IS DISTINCT FROM po.facility_id THEN
    RAISE EXCEPTION 'Goods Receipt location must be active in the Purchase Order facility.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF po.status NOT IN ('approved','partially_received') THEN RAISE EXCEPTION 'Goods Receipts require an approved Purchase Order.' USING ERRCODE='23514'; END IF;
    IF NEW.created_by_user_id IS NULL OR NEW.received_by_user_id IS NULL THEN RAISE EXCEPTION 'Goods Receipt creator and receiver are required.' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW.organization_id,NEW.receipt_number,NEW.created_by_user_id,NEW.received_by_user_id,NEW.received_at)
    IS DISTINCT FROM ROW(OLD.organization_id,OLD.receipt_number,OLD.created_by_user_id,OLD.received_by_user_id,OLD.received_at) THEN
    RAISE EXCEPTION 'Goods Receipt organization, number, creation actor, and received time are immutable.' USING ERRCODE='23514';
  END IF;
  IF OLD.status<>'draft' THEN
    IF ROW(NEW.status,NEW.organization_id,NEW.purchase_order_id,NEW.supplier_id,NEW.inventory_location_id,
      NEW.receipt_number,NEW.received_by_user_id,NEW.received_at,NEW.supplier_invoice_number,NEW.notes,
      NEW.created_by_user_id,NEW.posted_by_user_id,NEW.posted_at,NEW.cancelled_by_user_id,NEW.cancelled_at,NEW.cancellation_reason)
      IS NOT DISTINCT FROM ROW(OLD.status,OLD.organization_id,OLD.purchase_order_id,OLD.supplier_id,OLD.inventory_location_id,
      OLD.receipt_number,OLD.received_by_user_id,OLD.received_at,OLD.supplier_invoice_number,OLD.notes,
      OLD.created_by_user_id,OLD.posted_by_user_id,OLD.posted_at,OLD.cancelled_by_user_id,OLD.cancelled_at,OLD.cancellation_reason) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Posted or cancelled Goods Receipts are immutable.' USING ERRCODE='23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status='posted' AND (NEW.posted_at IS NULL OR NEW.posted_by_user_id IS NULL) THEN
      RAISE EXCEPTION 'Posting actor and timestamp are required.' USING ERRCODE='23514';
    ELSIF NEW.status='cancelled' AND (NEW.cancelled_at IS NULL OR NEW.cancelled_by_user_id IS NULL OR length(btrim(coalesce(NEW.cancellation_reason,'')))=0) THEN
      RAISE EXCEPTION 'Cancellation actor, timestamp, and reason are required.' USING ERRCODE='23514';
    ELSIF NEW.status NOT IN ('posted','cancelled') THEN
      RAISE EXCEPTION 'Invalid Goods Receipt workflow transition.' USING ERRCODE='23514';
    END IF;
    IF NEW.status='posted' THEN
      IF NOT EXISTS (SELECT 1 FROM hms.goods_receipt_items WHERE goods_receipt_id=NEW.id) THEN
        RAISE EXCEPTION 'A Goods Receipt must contain items before posting.' USING ERRCODE='23514';
      END IF;
      IF EXISTS (
        SELECT 1 FROM hms.goods_receipt_items current_line
        JOIN hms.purchase_order_items poi ON poi.id=current_line.purchase_order_item_id
        WHERE current_line.goods_receipt_id=NEW.id
          AND poi.quantity < current_line.quantity_received + coalesce((
            SELECT sum(prior_line.quantity_received) FROM hms.goods_receipt_items prior_line
            JOIN hms.goods_receipts prior_receipt ON prior_receipt.id=prior_line.goods_receipt_id
            WHERE prior_receipt.status='posted' AND prior_line.purchase_order_item_id=current_line.purchase_order_item_id
              AND prior_line.goods_receipt_id<>NEW.id
          ),0)
      ) THEN RAISE EXCEPTION 'Goods Receipt would exceed the ordered quantity.' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: procurement_validate_goods_receipt_item(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_validate_goods_receipt_item() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE gr hms.goods_receipts%ROWTYPE; poi hms.purchase_order_items%ROWTYPE; batch_item uuid;
BEGIN
  IF TG_OP='DELETE' THEN
    SELECT * INTO gr FROM hms.goods_receipts WHERE id=OLD.goods_receipt_id FOR UPDATE;
    IF gr.status<>'draft' THEN RAISE EXCEPTION 'Only draft Goods Receipt items can be deleted.' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO gr FROM hms.goods_receipts WHERE id=NEW.goods_receipt_id FOR UPDATE;
  IF gr.id IS NULL OR gr.status<>'draft' OR gr.organization_id IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Goods Receipt items can only be changed on a draft in the same organization.' USING ERRCODE='23514';
  END IF;
  SELECT * INTO poi FROM hms.purchase_order_items WHERE id=NEW.purchase_order_item_id AND organization_id=NEW.organization_id;
  IF poi.id IS NULL OR poi.purchase_order_id IS DISTINCT FROM gr.purchase_order_id OR poi.item_id IS DISTINCT FROM NEW.item_id THEN
    RAISE EXCEPTION 'Goods Receipt item must reference a matching Purchase Order item.' USING ERRCODE='23514';
  END IF;
  NEW.unit_cost:=poi.unit_cost;
  IF NEW.batch_id IS NOT NULL THEN
    SELECT item_id INTO batch_item FROM hms.inventory_batches WHERE id=NEW.batch_id;
    IF batch_item IS DISTINCT FROM NEW.item_id THEN RAISE EXCEPTION 'Inventory batch must belong to the received item.' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.expiry_date IS NOT NULL AND NEW.manufactured_date IS NOT NULL AND NEW.manufactured_date>NEW.expiry_date THEN
    RAISE EXCEPTION 'Manufacture date cannot be after expiry date.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: procurement_validate_purchase_order(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_validate_purchase_order() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE facility_org uuid; department_facility uuid; supplier_org uuid; supplier_status text; received_qty numeric;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status<>'draft' THEN RAISE EXCEPTION 'Only a draft Purchase Order can be deleted.' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  SELECT organization_id INTO facility_org FROM hms.facilities WHERE id=NEW.facility_id;
  IF facility_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Facility must belong to the Purchase Order organization.' USING ERRCODE='23514', CONSTRAINT='purchase_orders_facility_tenant_fkey';
  END IF;
  IF NEW.department_id IS NOT NULL THEN
    SELECT facility_id INTO department_facility FROM hms.departments WHERE id=NEW.department_id;
    IF department_facility IS DISTINCT FROM NEW.facility_id THEN
      RAISE EXCEPTION 'Department must belong to the Purchase Order facility.' USING ERRCODE='23514', CONSTRAINT='purchase_orders_department_facility_fkey';
    END IF;
  END IF;
  SELECT organization_id,status INTO supplier_org,supplier_status FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF supplier_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Supplier must belong to the Purchase Order organization.' USING ERRCODE='23514', CONSTRAINT='purchase_orders_supplier_tenant_fkey';
  END IF;
  IF TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id THEN
    IF supplier_status<>'active' THEN RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new Purchase Orders.' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.po_number IS DISTINCT FROM OLD.po_number
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Purchase Order organization, number, and creator are immutable.' USING ERRCODE='23514';
    END IF;
    IF OLD.status<>'draft' AND ROW(NEW.supplier_id,NEW.facility_id,NEW.department_id,NEW.ordered_at,NEW.expected_at,NEW.currency,NEW.notes)
       IS DISTINCT FROM ROW(OLD.supplier_id,OLD.facility_id,OLD.department_id,OLD.ordered_at,OLD.expected_at,OLD.currency,OLD.notes) THEN
      RAISE EXCEPTION 'Submitted Purchase Order details are immutable.' USING ERRCODE='23514';
    END IF;
    IF ROW(NEW.submitted_by_user_id,NEW.submitted_at,NEW.rejected_by_user_id,NEW.rejected_at,NEW.rejection_reason,
      NEW.cancelled_by_user_id,NEW.cancelled_at,NEW.cancellation_reason)
      IS DISTINCT FROM ROW(OLD.submitted_by_user_id,OLD.submitted_at,OLD.rejected_by_user_id,OLD.rejected_at,OLD.rejection_reason,
      OLD.cancelled_by_user_id,OLD.cancelled_at,OLD.cancellation_reason)
      AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Purchase Order workflow history fields cannot be edited after a transition.' USING ERRCODE='23514';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT ((OLD.status='draft' AND NEW.status IN ('submitted','cancelled'))
        OR (OLD.status='submitted' AND NEW.status IN ('approved','rejected','cancelled'))
        OR (OLD.status='approved' AND NEW.status IN ('partially_received','received','cancelled'))
        OR (OLD.status='partially_received' AND NEW.status='received')) THEN
        RAISE EXCEPTION 'Invalid Purchase Order workflow transition.' USING ERRCODE='23514';
      END IF;
      IF NEW.status='submitted' AND (NEW.submitted_at IS NULL OR NEW.submitted_by_user_id IS NULL) THEN
        RAISE EXCEPTION 'Submission actor and timestamp are required.' USING ERRCODE='23514';
      ELSIF NEW.status='submitted' AND NOT EXISTS (SELECT 1 FROM hms.purchase_order_items WHERE purchase_order_id=OLD.id) THEN
        RAISE EXCEPTION 'A Purchase Order must contain items before submission.' USING ERRCODE='23514';
      ELSIF NEW.status='approved' AND (NEW.approved_at IS NULL OR NEW.approved_by IS NULL) THEN
        RAISE EXCEPTION 'Approval actor and timestamp are required.' USING ERRCODE='23514';
      ELSIF NEW.status='rejected' AND (NEW.rejected_at IS NULL OR NEW.rejected_by_user_id IS NULL OR length(btrim(coalesce(NEW.rejection_reason,'')))=0) THEN
        RAISE EXCEPTION 'Rejection actor, timestamp, and reason are required.' USING ERRCODE='23514';
      ELSIF NEW.status='cancelled' AND (NEW.cancelled_at IS NULL OR NEW.cancelled_by_user_id IS NULL OR length(btrim(coalesce(NEW.cancellation_reason,'')))=0) THEN
        RAISE EXCEPTION 'Cancellation actor, timestamp, and reason are required.' USING ERRCODE='23514';
      END IF;
      IF NEW.status='cancelled' THEN
        SELECT coalesce(sum(quantity_received),0) INTO received_qty FROM hms.purchase_order_items WHERE purchase_order_id=OLD.id;
        IF received_qty>0 THEN RAISE EXCEPTION 'A Purchase Order with accepted receipts cannot be cancelled.' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT 1 FROM hms.goods_receipts WHERE purchase_order_id=OLD.id AND status='draft') THEN
          RAISE EXCEPTION 'Cancel or resolve draft Goods Receipts before cancelling the Purchase Order.' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status IN ('partially_received','received') THEN
        IF NEW.status='partially_received' AND (NOT EXISTS (
          SELECT 1 FROM hms.purchase_order_items WHERE purchase_order_id=OLD.id AND quantity_received>0
        ) OR NOT EXISTS (
          SELECT 1 FROM hms.purchase_order_items WHERE purchase_order_id=OLD.id AND quantity_received<quantity
        )) THEN RAISE EXCEPTION 'Partially received status requires some accepted and some outstanding quantity.' USING ERRCODE='23514'; END IF;
        IF NEW.status='received' AND EXISTS (
          SELECT 1 FROM hms.purchase_order_items WHERE purchase_order_id=OLD.id AND quantity_received<quantity
        ) THEN RAISE EXCEPTION 'Received status requires every Purchase Order item to be fully received.' USING ERRCODE='23514'; END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: procurement_validate_purchase_order_item(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.procurement_validate_purchase_order_item() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'hms'
    AS $$
DECLARE po_org uuid; po_status text; inv_item hms.inventory_items%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    SELECT status INTO po_status FROM hms.purchase_orders WHERE id=OLD.purchase_order_id FOR UPDATE;
    IF po_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Only draft Purchase Order items can be deleted.' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  SELECT organization_id,status INTO po_org,po_status FROM hms.purchase_orders WHERE id=NEW.purchase_order_id FOR UPDATE;
  IF po_org IS NULL OR po_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Purchase Order item must match its parent organization.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND po_status<>'draft' THEN RAISE EXCEPTION 'Items can only be added to a draft Purchase Order.' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
      RAISE EXCEPTION 'Purchase Order item ownership is immutable.' USING ERRCODE='23514';
    END IF;
    IF ROW(NEW.item_code_snapshot,NEW.item_name_snapshot,NEW.unit_snapshot,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.item_code_snapshot,OLD.item_name_snapshot,OLD.unit_snapshot,OLD.created_at) THEN
      RAISE EXCEPTION 'Purchase Order item snapshots and creation time are immutable.' USING ERRCODE='23514';
    END IF;
    IF po_status='draft' THEN
      IF NEW.quantity_received IS DISTINCT FROM OLD.quantity_received THEN RAISE EXCEPTION 'Receipt progress cannot be edited while a Purchase Order is draft.' USING ERRCODE='23514'; END IF;
    ELSIF po_status IN ('approved','partially_received') THEN
      IF ROW(NEW.item_id,NEW.quantity,NEW.unit_cost,NEW.discount_amount,NEW.tax_amount,NEW.line_total)
         IS DISTINCT FROM ROW(OLD.item_id,OLD.quantity,OLD.unit_cost,OLD.discount_amount,OLD.tax_amount,OLD.line_total)
         OR NEW.quantity_received<OLD.quantity_received THEN
        RAISE EXCEPTION 'Approved Purchase Order item pricing and quantities are immutable.' USING ERRCODE='23514';
      END IF;
      IF NEW.quantity_received IS DISTINCT FROM OLD.quantity_received AND NEW.quantity_received IS DISTINCT FROM coalesce((
        SELECT sum(gri.quantity_received) FROM hms.goods_receipt_items gri
        JOIN hms.goods_receipts gr ON gr.id=gri.goods_receipt_id
        WHERE gr.status='posted' AND gri.purchase_order_item_id=OLD.id
      ),0) THEN
        RAISE EXCEPTION 'Purchase Order receipt progress must equal quantities on posted Goods Receipts.' USING ERRCODE='23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'Purchase Order items are immutable in this workflow state.' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT * INTO inv_item FROM hms.inventory_items WHERE id=NEW.item_id AND organization_id=NEW.organization_id;
  IF inv_item.id IS NULL OR inv_item.active IS NOT TRUE THEN RAISE EXCEPTION 'Active Inventory item was not found in the Purchase Order organization.' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' OR NEW.item_id IS DISTINCT FROM OLD.item_id THEN
    NEW.item_code_snapshot:=inv_item.code;
    NEW.item_name_snapshot:=inv_item.name;
    NEW.unit_snapshot:=inv_item.unit_of_measure;
  END IF;
  NEW.line_total:=round(NEW.quantity*NEW.unit_cost,2)-NEW.discount_amount+NEW.tax_amount;
  IF NEW.line_total<0 THEN RAISE EXCEPTION 'Purchase Order line total cannot be negative.' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;


--
-- Name: reject_imaging_history_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.reject_imaging_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Imaging clinical history rows are immutable' USING ERRCODE='check_violation';
END;
$$;


--
-- Name: reject_nursing_history_mutation(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.reject_nursing_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Nursing history is append-only' USING ERRCODE='55000';
END;
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: validate_patient_user_link(); Type: FUNCTION; Schema: hms; Owner: -
--

CREATE FUNCTION hms.validate_patient_user_link() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
    patient_org uuid;
begin
    select p.organization_id
    into patient_org
    from hms.patients p
    where p.id = new.patient_id;

    if patient_org is null then
        raise exception 'Patient does not exist';
    end if;

    if patient_org <> new.organization_id then
        raise exception
            'Patient organization does not match link organization';
    end if;

    return new;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: admissions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.admissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    encounter_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    admission_number text NOT NULL,
    admitted_by_staff_id uuid,
    admission_type text,
    admission_source text,
    admission_reason text,
    admitted_at timestamp with time zone NOT NULL,
    expected_discharge_at timestamp with time zone,
    discharged_at timestamp with time zone,
    discharge_disposition text,
    status text DEFAULT 'admitted'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: allergies; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.allergies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    substance_code text,
    substance_name text NOT NULL,
    allergy_type text,
    clinical_status text,
    verification_status text,
    criticality text,
    reaction_summary text,
    onset_at timestamp with time zone,
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: ambulance_checks; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_id uuid NOT NULL,
    check_datetime timestamp with time zone DEFAULT now() NOT NULL,
    check_type character varying(50) NOT NULL,
    performed_by uuid,
    fuel_status character varying(50),
    tires_status character varying(50),
    lights_status character varying(50),
    brakes_status character varying(50),
    oxygen_status character varying(50),
    medical_equipment_status character varying(50),
    communication_status character varying(50),
    cleanliness_status character varying(50),
    overall_status character varying(40),
    problems_found text,
    corrective_action text,
    passed boolean,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_crew_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_crew_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    role character varying(60) NOT NULL,
    assigned_from timestamp with time zone DEFAULT now() NOT NULL,
    assigned_until timestamp with time zone,
    is_lead boolean DEFAULT false NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ambulance_crew_assignments_check CHECK (((assigned_until IS NULL) OR (assigned_until >= assigned_from)))
);


--
-- Name: ambulance_dispatches; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_dispatches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_request_id uuid NOT NULL,
    ambulance_id uuid NOT NULL,
    dispatch_number character varying(100) NOT NULL,
    dispatched_at timestamp with time zone,
    dispatch_staff_id uuid,
    accepted_at timestamp with time zone,
    crew_notes text,
    status character varying(40) DEFAULT 'assigned'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_equipment; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_equipment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_id uuid NOT NULL,
    asset_id uuid,
    equipment_name character varying(200) NOT NULL,
    equipment_code character varying(100),
    quantity integer DEFAULT 1 NOT NULL,
    condition_status character varying(40) DEFAULT 'available'::character varying,
    last_checked_at timestamp with time zone,
    next_check_at timestamp with time zone,
    checked_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ambulance_equipment_quantity_check CHECK ((quantity > 0))
);


--
-- Name: ambulance_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_id uuid NOT NULL,
    ambulance_request_id uuid,
    ambulance_transport_id uuid,
    event_datetime timestamp with time zone DEFAULT now() NOT NULL,
    event_type character varying(80) NOT NULL,
    severity character varying(30),
    description text,
    action_taken text,
    reported_by uuid,
    resolved_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_handovers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_handovers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_transport_id uuid NOT NULL,
    patient_id uuid,
    handover_datetime timestamp with time zone DEFAULT now() NOT NULL,
    handed_over_by uuid,
    received_by uuid,
    receiving_department_id uuid,
    receiving_facility_id uuid,
    clinical_summary text,
    condition text,
    vital_summary text,
    medications_given text,
    interventions text,
    devices_transferred text,
    pending_actions text,
    documents_transferred text,
    acknowledgement boolean DEFAULT false NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_requests; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    admission_id uuid,
    request_number character varying(100) NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    requested_by uuid,
    request_source character varying(50),
    transport_type character varying(50),
    priority character varying(30),
    reason text,
    clinical_information text,
    pickup_location text,
    pickup_facility_id uuid,
    destination_location text,
    destination_facility_id uuid,
    requested_pickup_time timestamp with time zone,
    special_requirements text,
    oxygen_required boolean DEFAULT false NOT NULL,
    ventilator_required boolean DEFAULT false NOT NULL,
    medical_escort_required boolean DEFAULT false NOT NULL,
    status character varying(40) DEFAULT 'requested'::character varying NOT NULL,
    cancellation_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_transports; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_transports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_dispatch_id uuid NOT NULL,
    patient_id uuid,
    started_at timestamp with time zone,
    pickup_arrival_at timestamp with time zone,
    patient_loaded_at timestamp with time zone,
    departed_pickup_at timestamp with time zone,
    arrived_destination_at timestamp with time zone,
    patient_handover_at timestamp with time zone,
    completed_at timestamp with time zone,
    pickup_location text,
    destination_location text,
    distance_km numeric(10,2),
    travel_notes text,
    clinical_condition_at_departure text,
    clinical_condition_at_arrival text,
    complications text,
    status character varying(40) DEFAULT 'planned'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ambulance_usage_logs; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulance_usage_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ambulance_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    odometer_km numeric(12,2),
    fuel_added numeric(12,2),
    fuel_unit character varying(20),
    recorded_by uuid,
    reason character varying(100),
    notes text
);


--
-- Name: ambulances; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ambulances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    asset_id uuid,
    ambulance_code character varying(100) NOT NULL,
    registration_number character varying(100),
    vehicle_type character varying(50),
    make character varying(100),
    model character varying(100),
    year integer,
    capacity integer,
    base_location_id uuid,
    status character varying(40) DEFAULT 'available'::character varying NOT NULL,
    oxygen_available boolean DEFAULT false NOT NULL,
    ventilator_available boolean DEFAULT false NOT NULL,
    cardiac_monitor_available boolean DEFAULT false NOT NULL,
    defibrillator_available boolean DEFAULT false NOT NULL,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: anesthesia_assessments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.anesthesia_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    surgery_request_id uuid,
    procedure_id uuid,
    theatre_session_id uuid,
    assessment_number text NOT NULL,
    assessed_by_staff_id uuid,
    assessment_at timestamp with time zone DEFAULT now() NOT NULL,
    planned_anesthesia_type text,
    indication text,
    diagnosis text,
    airway_assessment text,
    mallampati_class text,
    mouth_opening text,
    neck_mobility text,
    dentition_notes text,
    previous_anesthesia_history text,
    anesthesia_complications_history text,
    cardiovascular_assessment text,
    respiratory_assessment text,
    neurological_assessment text,
    renal_assessment text,
    hepatic_assessment text,
    endocrine_assessment text,
    pregnancy_status text,
    fasting_status text,
    allergy_summary text,
    medication_summary text,
    laboratory_summary text,
    blood_product_plan text,
    aspiration_risk text,
    thromboembolic_risk text,
    infection_risk text,
    asa_class text,
    anesthesia_risk_level text,
    airway_plan text,
    monitoring_plan text,
    analgesia_plan text,
    postoperative_disposition text,
    special_requirements text,
    consent_status text,
    consent_at timestamp with time zone,
    consent_by_staff_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE anesthesia_assessments; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.anesthesia_assessments IS '22A — Pre-anesthesia assessments';


--
-- Name: anesthesia_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.anesthesia_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    surgery_request_id uuid,
    procedure_id uuid,
    theatre_session_id uuid,
    anesthesia_assessment_id uuid,
    record_number text NOT NULL,
    anesthetist_staff_id uuid,
    anesthesia_type text NOT NULL,
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone,
    induction_at timestamp with time zone,
    airway_device text,
    airway_placement_notes text,
    ventilation_mode text,
    oxygen_concentration numeric,
    oxygen_unit text,
    anesthetic_agents text,
    analgesic_agents text,
    sedative_agents text,
    muscle_relaxants text,
    reversal_agents text,
    iv_fluids text,
    blood_products text,
    estimated_blood_loss_ml numeric,
    urine_output_ml numeric,
    hemodynamic_support text,
    vasoactive_agents text,
    intraoperative_vital_summary text,
    anesthesia_complications text,
    intervention_summary text,
    pain_management_plan text,
    postoperative_plan text,
    status text DEFAULT 'in_progress'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT anesthesia_records_blood_loss_check CHECK (((estimated_blood_loss_ml IS NULL) OR (estimated_blood_loss_ml >= (0)::numeric))),
    CONSTRAINT anesthesia_records_end_time_check CHECK (((end_at IS NULL) OR (end_at >= start_at))),
    CONSTRAINT anesthesia_records_oxygen_check CHECK (((oxygen_concentration IS NULL) OR ((oxygen_concentration >= (0)::numeric) AND (oxygen_concentration <= (100)::numeric)))),
    CONSTRAINT anesthesia_records_urine_check CHECK (((urine_output_ml IS NULL) OR (urine_output_ml >= (0)::numeric)))
);


--
-- Name: TABLE anesthesia_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.anesthesia_records IS '22B — Intraoperative anesthesia records';


--
-- Name: anesthesia_recoveries; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.anesthesia_recoveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    anesthesia_record_id uuid NOT NULL,
    procedure_id uuid,
    theatre_session_id uuid,
    recovery_number text NOT NULL,
    recovery_location_id uuid,
    assessed_by_staff_id uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    consciousness_level text,
    airway_status text,
    respiratory_status text,
    cardiovascular_status text,
    neurological_status text,
    pain_score numeric,
    nausea_score numeric,
    oxygen_support text,
    oxygen_flow numeric,
    oxygen_unit text,
    vital_summary text,
    airway_intervention text,
    analgesia_given text,
    antiemetics_given text,
    complications text,
    postoperative_instructions text,
    discharge_criteria text,
    disposition text,
    status text DEFAULT 'in_recovery'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT anesthesia_recoveries_nausea_check CHECK (((nausea_score IS NULL) OR (nausea_score >= (0)::numeric))),
    CONSTRAINT anesthesia_recoveries_oxygen_check CHECK (((oxygen_flow IS NULL) OR (oxygen_flow >= (0)::numeric))),
    CONSTRAINT anesthesia_recoveries_pain_check CHECK (((pain_score IS NULL) OR (pain_score >= (0)::numeric))),
    CONSTRAINT anesthesia_recoveries_times_check CHECK (((completed_at IS NULL) OR (completed_at >= started_at)))
);


--
-- Name: TABLE anesthesia_recoveries; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.anesthesia_recoveries IS '22C — Post-anesthesia recovery records';


--
-- Name: antenatal_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.antenatal_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    antenatal_number text NOT NULL,
    gravida integer,
    para integer,
    living_children integer,
    abortions integer,
    lmp_date date,
    edd_date date,
    gestational_age_weeks numeric,
    gestational_age_days integer,
    pregnancy_type text,
    high_risk boolean DEFAULT false NOT NULL,
    high_risk_reasons text,
    blood_group text,
    rhesus_factor text,
    prenatal_risk_notes text,
    past_obstetric_history text,
    medical_history text,
    surgical_history text,
    medication_history text,
    allergy_summary text,
    family_history text,
    social_history text,
    antenatal_exam_summary text,
    fundal_height_cm numeric,
    fetal_heart_rate numeric,
    fetal_movement_status text,
    fetal_presentation text,
    fetal_position text,
    blood_pressure_systolic numeric,
    blood_pressure_diastolic numeric,
    weight_kg numeric,
    hemoglobin_g_dl numeric,
    urine_summary text,
    ultrasound_summary text,
    laboratory_summary text,
    supplements text,
    immunizations text,
    antenatal_plan text,
    danger_signs_education text,
    next_visit_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    completed_at timestamp with time zone,
    attending_staff_id uuid,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT antenatal_abortions_check CHECK (((abortions IS NULL) OR (abortions >= 0))),
    CONSTRAINT antenatal_bp_check CHECK ((((blood_pressure_systolic IS NULL) AND (blood_pressure_diastolic IS NULL)) OR ((blood_pressure_systolic IS NOT NULL) AND (blood_pressure_diastolic IS NOT NULL) AND (blood_pressure_systolic > (0)::numeric) AND (blood_pressure_diastolic > (0)::numeric)))),
    CONSTRAINT antenatal_gestation_weeks_check CHECK (((gestational_age_weeks IS NULL) OR (gestational_age_weeks >= (0)::numeric))),
    CONSTRAINT antenatal_gravida_check CHECK (((gravida IS NULL) OR (gravida >= 0))),
    CONSTRAINT antenatal_living_check CHECK (((living_children IS NULL) OR (living_children >= 0))),
    CONSTRAINT antenatal_para_check CHECK (((para IS NULL) OR (para >= 0))),
    CONSTRAINT antenatal_weight_check CHECK (((weight_kg IS NULL) OR (weight_kg > (0)::numeric)))
);


--
-- Name: TABLE antenatal_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.antenatal_records IS '24A — Antenatal and pregnancy care records';


--
-- Name: app_users; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.app_users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_user_id uuid,
    username text,
    email text,
    phone text,
    status text DEFAULT 'active'::text NOT NULL,
    last_login_at timestamp with time zone,
    locale text DEFAULT 'en'::text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: appointments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    department_id uuid,
    provider_staff_id uuid,
    location_id uuid,
    appointment_type text,
    service_code text,
    reason text,
    status text DEFAULT 'booked'::text NOT NULL,
    priority text,
    scheduled_start timestamp with time zone NOT NULL,
    scheduled_end timestamp with time zone,
    arrived_at timestamp with time zone,
    checked_in_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    created_by uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: asset_maintenance; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.asset_maintenance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_id uuid NOT NULL,
    maintenance_type text NOT NULL,
    status text DEFAULT 'scheduled'::text NOT NULL,
    scheduled_at timestamp with time zone,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    performed_by_staff_id uuid,
    vendor_name text,
    cost numeric(14,2),
    findings text,
    work_performed text,
    next_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: assets; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    asset_number text NOT NULL,
    asset_type text NOT NULL,
    name text NOT NULL,
    manufacturer text,
    model text,
    serial_number text,
    department_id uuid,
    location_id uuid,
    purchase_date date,
    purchase_cost numeric(14,2),
    warranty_expiry_date date,
    expected_life_years numeric,
    status text DEFAULT 'active'::text NOT NULL,
    criticality text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: attendance; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    facility_id uuid,
    attendance_date date NOT NULL,
    check_in_at timestamp with time zone,
    check_out_at timestamp with time zone,
    source text,
    status text,
    notes text
);


--
-- Name: audit_logs; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.audit_logs (
    id bigint NOT NULL,
    organization_id uuid,
    user_id uuid,
    patient_id uuid,
    encounter_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid,
    old_values jsonb,
    new_values jsonb,
    reason text,
    ip_address inet,
    user_agent text,
    request_id text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: hms; Owner: -
--

CREATE SEQUENCE hms.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: hms; Owner: -
--

ALTER SEQUENCE hms.audit_logs_id_seq OWNED BY hms.audit_logs.id;


--
-- Name: authority_report_access; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.authority_report_access (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    authority_id uuid NOT NULL,
    facility_id uuid,
    department_id uuid,
    category_id uuid,
    report_type character varying(50),
    access_level character varying(50) DEFAULT 'summary'::character varying NOT NULL,
    can_view_individual_reports boolean DEFAULT false NOT NULL,
    can_view_patient_identity boolean DEFAULT false NOT NULL,
    can_view_reporter_identity boolean DEFAULT false NOT NULL,
    can_view_attachments boolean DEFAULT false NOT NULL,
    can_request_action boolean DEFAULT false NOT NULL,
    can_create_review boolean DEFAULT false NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT authority_report_access_check CHECK (((valid_until IS NULL) OR (valid_until >= valid_from)))
);


--
-- Name: authority_report_submissions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.authority_report_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    authority_id uuid NOT NULL,
    report_id uuid,
    recurring_issue_id uuid,
    submitted_by uuid,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    submission_type character varying(50),
    reference_number character varying(150),
    period_start timestamp with time zone,
    period_end timestamp with time zone,
    payload jsonb,
    status character varying(40) DEFAULT 'submitted'::character varying NOT NULL,
    response text,
    responded_at timestamp with time zone,
    notes text,
    CONSTRAINT authority_report_submissions_check CHECK (((report_id IS NOT NULL) OR (recurring_issue_id IS NOT NULL)))
);


--
-- Name: bed_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.bed_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admission_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    bed_id uuid NOT NULL,
    assigned_by_staff_id uuid,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    reason_for_change text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: beds; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.beds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ward_id uuid NOT NULL,
    room_id uuid,
    location_id uuid,
    bed_number text NOT NULL,
    bed_type text,
    operational_status text DEFAULT 'available'::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: billing_discounts; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.billing_discounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    discount_type text NOT NULL,
    requested_value numeric(14,2) NOT NULL,
    calculated_amount numeric(14,2),
    reason text NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    idempotency_key text NOT NULL,
    requested_by_user_id uuid NOT NULL,
    approved_by_user_id uuid,
    approved_at timestamp with time zone,
    rejected_by_user_id uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_discounts_approval_check CHECK ((((status = 'approved'::text) AND (calculated_amount IS NOT NULL) AND (approved_by_user_id IS NOT NULL) AND (approved_at IS NOT NULL)) OR ((status <> 'approved'::text) AND (calculated_amount IS NULL) AND (approved_by_user_id IS NULL) AND (approved_at IS NULL)))),
    CONSTRAINT billing_discounts_discount_type_check CHECK ((discount_type = ANY (ARRAY['amount'::text, 'percent'::text]))),
    CONSTRAINT billing_discounts_percent_range_check CHECK (((discount_type <> 'percent'::text) OR (requested_value <= (100)::numeric))),
    CONSTRAINT billing_discounts_reason_check CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT billing_discounts_rejection_check CHECK ((((status = 'rejected'::text) AND (rejected_by_user_id IS NOT NULL) AND (rejected_at IS NOT NULL) AND (length(btrim(COALESCE(rejection_reason, ''::text))) > 0)) OR ((status <> 'rejected'::text) AND (rejected_by_user_id IS NULL) AND (rejected_at IS NULL) AND (rejection_reason IS NULL)))),
    CONSTRAINT billing_discounts_requested_value_check CHECK ((requested_value > (0)::numeric)),
    CONSTRAINT billing_discounts_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: billing_number_sequences; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.billing_number_sequences (
    organization_id uuid NOT NULL,
    document_type text NOT NULL,
    next_value bigint DEFAULT 1 NOT NULL,
    CONSTRAINT billing_number_sequences_document_type_check CHECK ((document_type = ANY (ARRAY['account'::text, 'invoice'::text, 'payment'::text]))),
    CONSTRAINT billing_number_sequences_next_value_check CHECK ((next_value > 0))
);


--
-- Name: blood_crossmatches; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_crossmatches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    blood_request_id uuid NOT NULL,
    blood_unit_id uuid NOT NULL,
    tested_by_staff_id uuid,
    tested_at timestamp with time zone,
    result text,
    compatible boolean,
    notes text
);


--
-- Name: blood_donations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_donations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    donor_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    donation_number text NOT NULL,
    donation_type text,
    collected_at timestamp with time zone NOT NULL,
    collected_by_staff_id uuid,
    volume_ml numeric,
    screening_status text,
    notes text
);


--
-- Name: blood_donors; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_donors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    donor_number text NOT NULL,
    full_name text NOT NULL,
    sex_at_birth text,
    date_of_birth date,
    blood_group text,
    rhesus_factor text,
    phone text,
    address text,
    eligibility_status text,
    last_donation_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: blood_issues; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    blood_request_id uuid NOT NULL,
    blood_unit_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    issued_by_staff_id uuid,
    received_by_staff_id uuid,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'issued'::text NOT NULL,
    returned_at timestamp with time zone,
    return_reason text,
    transfused_at timestamp with time zone,
    reaction_note text
);


--
-- Name: blood_requests; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    requested_by_staff_id uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    component_type text NOT NULL,
    blood_group text,
    rhesus_factor text,
    quantity_units integer DEFAULT 1 NOT NULL,
    priority text,
    reason text,
    status text DEFAULT 'requested'::text NOT NULL,
    approved_by_staff_id uuid,
    approved_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: blood_units; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.blood_units (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    donation_id uuid,
    facility_id uuid NOT NULL,
    unit_number text NOT NULL,
    component_type text NOT NULL,
    blood_group text,
    rhesus_factor text,
    volume_ml numeric,
    collected_at timestamp with time zone,
    expires_at timestamp with time zone,
    storage_location_id uuid,
    status text DEFAULT 'available'::text NOT NULL,
    quarantine_reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: care_plan_goal_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.care_plan_goal_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    goal_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT care_plan_goal_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT care_plan_goal_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: care_plan_goals; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.care_plan_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    care_plan_id uuid NOT NULL,
    description text NOT NULL,
    target_value text,
    target_date date,
    status text DEFAULT 'active'::text NOT NULL,
    outcome text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    created_by_staff_id uuid
);


--
-- Name: care_plan_interventions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.care_plan_interventions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    care_plan_id uuid NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    assigned_to_staff_id uuid,
    due_at timestamp with time zone,
    created_by_user_id uuid NOT NULL,
    created_by_staff_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT care_plan_interventions_description_check CHECK ((length(btrim(description)) > 0)),
    CONSTRAINT care_plan_interventions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text, 'cancelled'::text])))
);


--
-- Name: care_plan_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.care_plan_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    care_plan_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT care_plan_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT care_plan_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: care_plans; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.care_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    title text NOT NULL,
    description text,
    status text DEFAULT 'active'::text NOT NULL,
    intent text,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    author_staff_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    owner_staff_id uuid,
    review_due_at timestamp with time zone
);


--
-- Name: charge_catalog; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.charge_catalog (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    category text,
    department_id uuid,
    default_price numeric(14,2) DEFAULT 0 NOT NULL,
    taxable boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: claims; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    coverage_id uuid,
    invoice_id uuid,
    claim_number text,
    status text DEFAULT 'draft'::text NOT NULL,
    claimed_amount numeric(14,2) DEFAULT 0 NOT NULL,
    approved_amount numeric(14,2),
    submitted_at timestamp with time zone,
    responded_at timestamp with time zone,
    rejection_reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    organization_id uuid NOT NULL,
    claim_date date DEFAULT CURRENT_DATE NOT NULL,
    submitted_amount numeric(14,2),
    rejected_amount numeric(14,2),
    notes text,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    submitted_by_user_id uuid,
    accepted_by_user_id uuid,
    approved_by_user_id uuid,
    rejected_by_user_id uuid,
    cancelled_by_user_id uuid,
    approved_at timestamp with time zone,
    accepted_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancelled_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT claims_amounts_check CHECK (((claimed_amount >= (0)::numeric) AND ((approved_amount IS NULL) OR (approved_amount >= (0)::numeric)) AND ((submitted_amount IS NULL) OR (submitted_amount >= (0)::numeric)) AND ((rejected_amount IS NULL) OR (rejected_amount >= (0)::numeric)) AND ((COALESCE(approved_amount, (0)::numeric) + COALESCE(rejected_amount, (0)::numeric)) <= claimed_amount))),
    CONSTRAINT claims_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'ready'::text, 'submitted'::text, 'accepted'::text, 'rejected'::text, 'partially_approved'::text, 'approved'::text, 'paid'::text, 'cancelled'::text])))
);


--
-- Name: clinical_handovers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.clinical_handovers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    department_id uuid,
    from_staff_id uuid,
    to_staff_id uuid,
    handover_type text NOT NULL,
    handed_over_at timestamp with time zone DEFAULT now() NOT NULL,
    situation text,
    background text,
    assessment text,
    recommendation text,
    pending_items text,
    acknowledged_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    admission_id uuid
);


--
-- Name: clinical_notes; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.clinical_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    author_staff_id uuid,
    note_type text NOT NULL,
    title text,
    body text NOT NULL,
    status text DEFAULT 'final'::text NOT NULL,
    signed_at timestamp with time zone,
    signed_by uuid,
    amended_from_note_id uuid,
    confidential boolean DEFAULT false NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: conditions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.conditions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    code_system text,
    code text,
    name text NOT NULL,
    category text,
    clinical_status text,
    verification_status text,
    severity text,
    onset_at timestamp with time zone,
    abatement_at timestamp with time zone,
    diagnosed_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: consents; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.consents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    consent_type text NOT NULL,
    status text NOT NULL,
    granted_by_name text,
    relationship_to_patient text,
    granted_at timestamp with time zone,
    expires_at timestamp with time zone,
    withdrawn_at timestamp with time zone,
    witness_staff_id uuid,
    document_id uuid,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: delivery_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.delivery_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    antenatal_id uuid,
    labor_id uuid,
    delivery_number text NOT NULL,
    delivery_at timestamp with time zone NOT NULL,
    delivery_mode text NOT NULL,
    indication text,
    place_of_delivery text,
    delivering_staff_id uuid,
    assistant_staff_id uuid,
    anesthesia_type text,
    analgesia_given text,
    episiotomy boolean,
    perineal_tear_degree text,
    placenta_delivery_at timestamp with time zone,
    placenta_complete boolean,
    estimated_blood_loss_ml numeric,
    maternal_complications text,
    maternal_condition text,
    postpartum_hemorrhage boolean DEFAULT false NOT NULL,
    hemorrhage_management text,
    cord_clamping text,
    cord_complications text,
    cord_blood_collected boolean DEFAULT false NOT NULL,
    number_of_newborns integer DEFAULT 1 NOT NULL,
    birth_summary text,
    immediate_maternal_plan text,
    newborn_plan text,
    status text DEFAULT 'completed'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_blood_loss_check CHECK (((estimated_blood_loss_ml IS NULL) OR (estimated_blood_loss_ml >= (0)::numeric))),
    CONSTRAINT delivery_newborn_count_check CHECK ((number_of_newborns >= 1))
);


--
-- Name: TABLE delivery_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.delivery_records IS '24C — Delivery and birth event records';


--
-- Name: departments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.departments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    parent_department_id uuid,
    code text NOT NULL,
    name text NOT NULL,
    department_type text,
    description text,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: discharges; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.discharges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admission_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    discharged_by_staff_id uuid,
    discharged_at timestamp with time zone NOT NULL,
    disposition text,
    final_diagnosis_summary text,
    treatment_summary text,
    discharge_instructions text,
    follow_up_plan text,
    medication_summary text,
    condition_at_discharge text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: documents; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    document_type text NOT NULL,
    title text NOT NULL,
    storage_provider text DEFAULT 'supabase'::text NOT NULL,
    storage_bucket text,
    storage_path text NOT NULL,
    mime_type text,
    file_size bigint,
    checksum text,
    status text DEFAULT 'active'::text NOT NULL,
    uploaded_by_user_id uuid,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: emergency_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.emergency_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    encounter_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    event_type text NOT NULL,
    severity text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    lead_staff_id uuid,
    summary text,
    outcome text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: encounter_charges; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.encounter_charges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    charge_id uuid,
    source_type text,
    source_id uuid,
    description text NOT NULL,
    quantity numeric(12,3) DEFAULT 1 NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    discount_amount numeric(14,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(14,2) DEFAULT 0 NOT NULL,
    total_amount numeric(14,2) NOT NULL,
    status text DEFAULT 'unbilled'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    organization_id uuid NOT NULL,
    admission_id uuid,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    charged_by_user_id uuid,
    charged_by_staff_id uuid,
    reserved_invoice_id uuid,
    idempotency_key text,
    reversed_at timestamp with time zone,
    reversed_by_user_id uuid,
    reversal_reason text,
    CONSTRAINT billing_charge_amount_check CHECK (((quantity > (0)::numeric) AND (unit_price >= (0)::numeric) AND (discount_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (discount_amount <= round((quantity * unit_price), 2)) AND (total_amount = round((((quantity * unit_price) - discount_amount) + tax_amount), 2)))),
    CONSTRAINT billing_charge_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT billing_charge_reservation_check CHECK (((status = ANY (ARRAY['reserved'::text, 'invoiced'::text])) = (reserved_invoice_id IS NOT NULL))),
    CONSTRAINT billing_charge_source_pair_check CHECK (((source_type IS NULL) = (source_id IS NULL))),
    CONSTRAINT billing_charge_status_check CHECK ((status = ANY (ARRAY['unbilled'::text, 'reserved'::text, 'invoiced'::text, 'reversed'::text])))
);


--
-- Name: encounter_locations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.encounter_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    encounter_id uuid NOT NULL,
    location_id uuid NOT NULL,
    status text,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone
);


--
-- Name: encounter_participants; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.encounter_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    encounter_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    participant_role text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    is_primary boolean DEFAULT false NOT NULL
);


--
-- Name: encounters; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.encounters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    appointment_id uuid,
    encounter_number text NOT NULL,
    encounter_type text NOT NULL,
    service_type text,
    department_id uuid,
    location_id uuid,
    attending_staff_id uuid,
    status text DEFAULT 'planned'::text NOT NULL,
    priority text,
    reason_for_visit text,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    discharge_disposition text,
    created_by uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: expense_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.expense_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    expense_id uuid NOT NULL,
    event_type text NOT NULL,
    actor_user_id uuid NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text,
    old_values jsonb,
    new_values jsonb,
    related_expense_id uuid,
    request_id text,
    CONSTRAINT expense_events_event_type_check CHECK ((event_type = ANY (ARRAY['created'::text, 'updated'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'paid'::text, 'voided'::text, 'corrected'::text])))
);


--
-- Name: expense_number_sequences; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.expense_number_sequences (
    organization_id uuid NOT NULL,
    document_year integer NOT NULL,
    next_value bigint DEFAULT 1 NOT NULL,
    CONSTRAINT expense_number_sequences_document_year_check CHECK (((document_year >= 2000) AND (document_year <= 9999))),
    CONSTRAINT expense_number_sequences_next_value_check CHECK ((next_value > 0))
);


--
-- Name: expenses; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    department_id uuid,
    expense_number text NOT NULL,
    category text NOT NULL,
    description text NOT NULL,
    supplier_id uuid,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    amount numeric(14,2) NOT NULL,
    expense_date date NOT NULL,
    payment_method text,
    reference_number text,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    status text DEFAULT 'draft'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_by uuid,
    submitted_at timestamp with time zone,
    rejected_by uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    paid_by uuid,
    paid_at timestamp with time zone,
    paid_via text,
    paid_reference text,
    voided_by uuid,
    voided_at timestamp with time zone,
    void_reason text,
    corrected_from_expense_id uuid,
    correction_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expenses_actor_timestamp_pairs_check CHECK ((((submitted_by IS NULL) = (submitted_at IS NULL)) AND ((approved_by IS NULL) = (approved_at IS NULL)) AND ((rejected_by IS NULL) = (rejected_at IS NULL)) AND ((cancelled_by IS NULL) = (cancelled_at IS NULL)) AND ((paid_by IS NULL) = (paid_at IS NULL)) AND ((voided_by IS NULL) = (voided_at IS NULL)))),
    CONSTRAINT expenses_amount_nonnegative_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT expenses_category_check CHECK ((category = ANY (ARRAY['Utilities'::text, 'Rent'::text, 'Supplies'::text, 'Maintenance'::text, 'Transport'::text, 'Equipment'::text, 'Services'::text, 'Other'::text]))),
    CONSTRAINT expenses_currency_check CHECK (((currency)::text ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT expenses_department_requires_facility_check CHECK (((department_id IS NULL) OR (facility_id IS NOT NULL))),
    CONSTRAINT expenses_expense_number_nonempty_check CHECK ((length(btrim(expense_number)) > 0)),
    CONSTRAINT expenses_paid_via_check CHECK (((paid_via IS NULL) OR (paid_via = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text, 'MOBILE_MONEY'::text, 'CARD'::text, 'OTHER'::text])))),
    CONSTRAINT expenses_payment_method_check CHECK (((payment_method IS NULL) OR (payment_method = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text, 'MOBILE_MONEY'::text, 'CARD'::text, 'OTHER'::text])))),
    CONSTRAINT expenses_reason_state_check CHECK (((((status = 'rejected'::text) AND (length(btrim(COALESCE(rejection_reason, ''::text))) > 0)) OR ((status <> 'rejected'::text) AND (rejection_reason IS NULL))) AND (((status = 'cancelled'::text) AND (length(btrim(COALESCE(cancellation_reason, ''::text))) > 0)) OR ((status <> 'cancelled'::text) AND (cancellation_reason IS NULL))) AND (((status = 'voided'::text) AND (length(btrim(COALESCE(void_reason, ''::text))) > 0)) OR ((status <> 'voided'::text) AND (void_reason IS NULL))) AND ((paid_at IS NULL) = (paid_via IS NULL)) AND ((paid_at IS NOT NULL) OR (paid_reference IS NULL)) AND ((corrected_from_expense_id IS NULL) = (correction_reason IS NULL)) AND ((corrected_from_expense_id IS NULL) OR (status = 'draft'::text)))),
    CONSTRAINT expenses_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'paid'::text, 'voided'::text]))),
    CONSTRAINT expenses_workflow_state_check CHECK ((((status = 'draft'::text) AND (submitted_at IS NULL) AND (approved_at IS NULL) AND (rejected_at IS NULL) AND (cancelled_at IS NULL) AND (paid_at IS NULL) AND (voided_at IS NULL)) OR ((status = 'submitted'::text) AND (submitted_by IS NOT NULL) AND (approved_by IS NULL) AND (rejected_by IS NULL) AND (cancelled_by IS NULL) AND (paid_by IS NULL) AND (voided_by IS NULL)) OR ((status = 'approved'::text) AND (submitted_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (rejected_by IS NULL) AND (cancelled_by IS NULL) AND (paid_by IS NULL) AND (voided_by IS NULL)) OR ((status = 'rejected'::text) AND (submitted_by IS NOT NULL) AND (rejected_by IS NOT NULL) AND (length(btrim(COALESCE(rejection_reason, ''::text))) > 0) AND (approved_by IS NULL) AND (cancelled_by IS NULL) AND (paid_by IS NULL) AND (voided_by IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_by IS NOT NULL) AND (length(btrim(COALESCE(cancellation_reason, ''::text))) > 0) AND (approved_by IS NULL) AND (rejected_by IS NULL) AND (paid_by IS NULL) AND (voided_by IS NULL)) OR ((status = 'paid'::text) AND (submitted_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (paid_by IS NOT NULL) AND (paid_via IS NOT NULL) AND (rejected_by IS NULL) AND (cancelled_by IS NULL) AND (voided_by IS NULL)) OR ((status = 'voided'::text) AND (submitted_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (voided_by IS NOT NULL) AND (length(btrim(COALESCE(void_reason, ''::text))) > 0) AND (rejected_by IS NULL) AND (cancelled_by IS NULL))))
);


--
-- Name: external_identifiers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.external_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    external_system text NOT NULL,
    external_identifier text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: facilities; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.facilities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    facility_type text,
    phone text,
    email text,
    address_line1 text,
    address_line2 text,
    city text,
    region text,
    country_code character(2),
    latitude numeric(9,6),
    longitude numeric(9,6),
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: form_definitions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.form_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    module text,
    version integer DEFAULT 1 NOT NULL,
    schema_json jsonb NOT NULL,
    active boolean DEFAULT true NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: form_submissions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.form_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    form_definition_id uuid NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    submitted_by_user_id uuid,
    data_json jsonb NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    amended_from_submission_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: gas_cylinder_movements; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.gas_cylinder_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cylinder_id uuid NOT NULL,
    from_location_id uuid,
    to_location_id uuid,
    movement_type text NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    moved_by_staff_id uuid,
    moved_at timestamp with time zone DEFAULT now() NOT NULL,
    returned_at timestamp with time zone,
    notes text
);


--
-- Name: gas_cylinders; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.gas_cylinders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    gas_type_id uuid NOT NULL,
    cylinder_number text NOT NULL,
    serial_number text,
    capacity numeric,
    capacity_unit text,
    current_location_id uuid,
    status text DEFAULT 'available'::text NOT NULL,
    last_filled_at timestamp with time zone,
    last_inspected_at timestamp with time zone,
    next_inspection_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: gas_types; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.gas_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    unit text,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: goods_receipt_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.goods_receipt_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    goods_receipt_id uuid NOT NULL,
    item_id uuid NOT NULL,
    batch_id uuid,
    quantity_received numeric NOT NULL,
    quantity_rejected numeric DEFAULT 0 NOT NULL,
    unit_cost numeric(14,4),
    rejection_reason text,
    organization_id uuid NOT NULL,
    purchase_order_item_id uuid NOT NULL,
    batch_number text,
    lot_number text,
    manufactured_date date,
    expiry_date date,
    CONSTRAINT goods_receipt_items_quantity_check CHECK (((quantity_received >= (0)::numeric) AND (quantity_rejected >= (0)::numeric) AND ((quantity_received + quantity_rejected) > (0)::numeric) AND ((quantity_rejected = (0)::numeric) OR (length(btrim(COALESCE(rejection_reason, ''::text))) > 0)) AND (quantity_received = round(quantity_received, 3)) AND (quantity_rejected = round(quantity_rejected, 3)) AND ((unit_cost IS NULL) OR ((unit_cost >= (0)::numeric) AND (unit_cost = round(unit_cost, 2))))))
);


--
-- Name: goods_receipts; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.goods_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    inventory_location_id uuid NOT NULL,
    receipt_number text NOT NULL,
    received_by_user_id uuid NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    supplier_invoice_number text,
    notes text,
    organization_id uuid NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by_user_id uuid,
    posted_by_user_id uuid,
    posted_at timestamp with time zone,
    cancelled_by_user_id uuid,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT goods_receipts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'posted'::text, 'cancelled'::text])))
);


--
-- Name: icu_assessments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    assessment_datetime timestamp with time zone DEFAULT now() NOT NULL,
    assessment_type character varying(50),
    assessed_by uuid,
    airway_status text,
    breathing_status text,
    circulation_status text,
    neurological_status text,
    renal_status text,
    gastrointestinal_status text,
    infection_status text,
    skin_status text,
    mobility_status text,
    nutrition_status text,
    fluid_status text,
    assessment_summary text,
    clinical_plan text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_bed_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_bed_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    icu_bed_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    reason text,
    assigned_by uuid,
    released_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT icu_bed_assignments_check CHECK (((released_at IS NULL) OR (released_at >= assigned_at)))
);


--
-- Name: icu_beds; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_beds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_unit_id uuid NOT NULL,
    bed_id uuid,
    bed_number character varying(50) NOT NULL,
    bed_type character varying(50),
    monitoring_level character varying(50),
    has_cardiac_monitor boolean DEFAULT false NOT NULL,
    has_ventilator boolean DEFAULT false NOT NULL,
    has_oxygen boolean DEFAULT false NOT NULL,
    has_suction boolean DEFAULT false NOT NULL,
    status character varying(30) DEFAULT 'available'::character varying NOT NULL,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_clinical_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_clinical_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    event_datetime timestamp with time zone DEFAULT now() NOT NULL,
    event_type character varying(100) NOT NULL,
    severity character varying(30),
    description text,
    intervention text,
    outcome text,
    staff_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_discharge_summaries; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_discharge_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    summary_datetime timestamp with time zone DEFAULT now() NOT NULL,
    prepared_by uuid,
    admission_summary text,
    major_events text,
    procedures text,
    treatments text,
    medications text,
    clinical_course text,
    condition_at_transfer text,
    outstanding_issues text,
    follow_up_plan text,
    destination character varying(100),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_fluid_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_fluid_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    record_datetime timestamp with time zone DEFAULT now() NOT NULL,
    record_type character varying(30) NOT NULL,
    category character varying(100),
    amount numeric(12,2) NOT NULL,
    unit character varying(30) DEFAULT 'ml'::character varying NOT NULL,
    source_description text,
    recorded_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT icu_fluid_records_amount_check CHECK ((amount >= (0)::numeric))
);


--
-- Name: icu_handovers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_handovers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    handover_datetime timestamp with time zone DEFAULT now() NOT NULL,
    from_staff_id uuid,
    to_staff_id uuid,
    shift character varying(50),
    clinical_summary text,
    current_condition text,
    active_problems text,
    medications text,
    devices text,
    pending_tasks text,
    risks text,
    escalation_plan text,
    notes text,
    acknowledged_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_monitoring_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_monitoring_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    recorded_by uuid,
    heart_rate numeric(8,2),
    respiratory_rate numeric(8,2),
    systolic_bp numeric(8,2),
    diastolic_bp numeric(8,2),
    mean_arterial_pressure numeric(8,2),
    oxygen_saturation numeric(8,2),
    temperature numeric(6,2),
    glucose numeric(10,2),
    consciousness_level character varying(50),
    pain_score numeric(5,2),
    oxygen_support character varying(100),
    oxygen_flow numeric(10,2),
    oxygen_unit character varying(30),
    neurological_status text,
    respiratory_status text,
    cardiovascular_status text,
    other_findings text,
    source character varying(50) DEFAULT 'manual'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_rounds; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    round_datetime timestamp with time zone DEFAULT now() NOT NULL,
    round_type character varying(50),
    lead_staff_id uuid,
    participants text,
    clinical_summary text,
    assessment text,
    plan text,
    pending_actions text,
    escalation_required boolean DEFAULT false NOT NULL,
    escalation_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: icu_stays; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_stays (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    admission_id uuid,
    icu_unit_id uuid NOT NULL,
    icu_bed_id uuid,
    stay_number character varying(100) NOT NULL,
    admission_datetime timestamp with time zone DEFAULT now() NOT NULL,
    admission_source character varying(50),
    admission_reason text,
    primary_diagnosis text,
    acuity_level character varying(30),
    attending_staff_id uuid,
    admitting_staff_id uuid,
    discharge_datetime timestamp with time zone,
    discharge_destination character varying(50),
    discharge_reason text,
    status character varying(30) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT icu_stays_check CHECK (((discharge_datetime IS NULL) OR (discharge_datetime >= admission_datetime)))
);


--
-- Name: icu_units; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.icu_units (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    department_id uuid,
    location_id uuid,
    code character varying(50) NOT NULL,
    name character varying(200) NOT NULL,
    icu_type character varying(50),
    description text,
    capacity integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT icu_units_capacity_check CHECK ((capacity >= 0))
);


--
-- Name: imaging_critical_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.imaging_critical_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    imaging_report_id uuid NOT NULL,
    event_type text NOT NULL,
    recipient text NOT NULL,
    contact_method text,
    event_note text,
    recorded_by_user_id uuid NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT imaging_critical_events_contact_method_check CHECK ((((event_type = 'notification_documented'::text) AND (contact_method IS NOT NULL) AND (contact_method = ANY (ARRAY['phone'::text, 'in_person'::text, 'secure_message'::text, 'other'::text]))) OR ((event_type = 'acknowledgement_recorded'::text) AND (contact_method IS NULL)))),
    CONSTRAINT imaging_critical_events_event_type_check CHECK ((event_type = ANY (ARRAY['notification_documented'::text, 'acknowledgement_recorded'::text]))),
    CONSTRAINT imaging_critical_events_recipient_check CHECK ((length(btrim(recipient)) > 0))
);


--
-- Name: imaging_orders; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.imaging_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_request_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    modality text,
    body_site text,
    status text DEFAULT 'ordered'::text NOT NULL,
    scheduled_at timestamp with time zone,
    performed_at timestamp with time zone,
    organization_id uuid NOT NULL,
    CONSTRAINT imaging_orders_workflow_check CHECK (((status = ANY (ARRAY['ordered'::text, 'scheduled'::text, 'in_progress'::text, 'performed'::text, 'completed'::text, 'cancelled'::text])) AND ((status <> ALL (ARRAY['scheduled'::text, 'in_progress'::text, 'performed'::text, 'completed'::text])) OR (scheduled_at IS NOT NULL)) AND ((status <> ALL (ARRAY['performed'::text, 'completed'::text])) OR (performed_at IS NOT NULL))))
);


--
-- Name: imaging_report_versions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.imaging_report_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    imaging_report_id uuid NOT NULL,
    version_number integer NOT NULL,
    status text NOT NULL,
    imaging_order_id uuid NOT NULL,
    imaging_study_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    radiologist_staff_id uuid,
    findings text,
    impression text,
    issued_at timestamp with time zone,
    verified_at timestamp with time zone,
    is_critical boolean NOT NULL,
    metadata jsonb NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    correction_reason text NOT NULL,
    CONSTRAINT imaging_report_versions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT imaging_report_versions_status_check CHECK ((status = ANY (ARRAY['verified'::text, 'amended'::text]))),
    CONSTRAINT imaging_report_versions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: imaging_reports; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.imaging_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    imaging_order_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    radiologist_staff_id uuid,
    findings text,
    impression text,
    status text DEFAULT 'preliminary'::text NOT NULL,
    issued_at timestamp with time zone,
    verified_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    organization_id uuid NOT NULL,
    imaging_study_id uuid NOT NULL,
    is_critical boolean DEFAULT false NOT NULL,
    current_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT imaging_reports_workflow_check CHECK (((status = ANY (ARRAY['draft'::text, 'preliminary'::text, 'verified'::text, 'amended'::text, 'cancelled'::text])) AND (current_version >= 1) AND ((status <> 'verified'::text) OR (verified_at IS NOT NULL))))
);


--
-- Name: imaging_studies; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.imaging_studies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    imaging_order_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    accession_number text,
    study_instance_uid text,
    modality text,
    study_date timestamp with time zone,
    external_pacs_url text,
    storage_reference text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    organization_id uuid NOT NULL,
    status text DEFAULT 'received'::text NOT NULL,
    CONSTRAINT imaging_studies_workflow_check CHECK ((status = ANY (ARRAY['legacy_unclassified'::text, 'received'::text, 'in_reporting'::text, 'reported'::text, 'cancelled'::text])))
);


--
-- Name: incidents; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.incidents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    department_id uuid,
    incident_number text NOT NULL,
    incident_type text NOT NULL,
    severity text,
    description text NOT NULL,
    occurred_at timestamp with time zone,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    reported_by_user_id uuid,
    assigned_to_user_id uuid,
    status text DEFAULT 'reported'::text NOT NULL,
    investigation_summary text,
    corrective_action text,
    closed_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: insurance_claim_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.insurance_claim_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    claim_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_item_id uuid,
    encounter_charge_id uuid,
    service_date date,
    description text NOT NULL,
    quantity numeric(12,3) DEFAULT 1 NOT NULL,
    billed_amount numeric(14,2) NOT NULL,
    submitted_amount numeric(14,2) NOT NULL,
    approved_amount numeric(14,2),
    patient_responsibility_amount numeric(14,2),
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT insurance_claim_item_approved_check CHECK (((approved_amount IS NULL) OR ((approved_amount >= (0)::numeric) AND (approved_amount <= submitted_amount)))),
    CONSTRAINT insurance_claim_item_responsibility_check CHECK (((patient_responsibility_amount IS NULL) OR ((patient_responsibility_amount >= (0)::numeric) AND (patient_responsibility_amount <= billed_amount)))),
    CONSTRAINT insurance_claim_item_source_check CHECK (((invoice_item_id IS NOT NULL) OR (encounter_charge_id IS NOT NULL))),
    CONSTRAINT insurance_claim_items_billed_amount_check CHECK ((billed_amount >= (0)::numeric)),
    CONSTRAINT insurance_claim_items_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT insurance_claim_items_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'accepted'::text, 'rejected'::text, 'partially_approved'::text, 'approved'::text, 'cancelled'::text]))),
    CONSTRAINT insurance_claim_items_submitted_amount_check CHECK ((submitted_amount >= (0)::numeric))
);


--
-- Name: insurance_eligibility_checks; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.insurance_eligibility_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    coverage_id uuid NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    status text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    checked_by_user_id uuid NOT NULL,
    reference_number text,
    notes text,
    effective_from date,
    effective_to date,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT insurance_eligibility_checks_source_check CHECK ((source = 'manual'::text)),
    CONSTRAINT insurance_eligibility_checks_status_check CHECK ((status = ANY (ARRAY['unknown'::text, 'pending'::text, 'eligible'::text, 'ineligible'::text, 'expired'::text]))),
    CONSTRAINT insurance_eligibility_dates_check CHECK (((effective_to IS NULL) OR (effective_from IS NULL) OR (effective_from <= effective_to)))
);


--
-- Name: insurance_number_sequences; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.insurance_number_sequences (
    organization_id uuid NOT NULL,
    document_type text NOT NULL,
    next_value bigint DEFAULT 1 NOT NULL,
    CONSTRAINT insurance_number_sequences_document_type_check CHECK ((document_type = 'claim'::text)),
    CONSTRAINT insurance_number_sequences_next_value_check CHECK ((next_value > 0))
);


--
-- Name: integration_endpoints; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.integration_endpoints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    name text NOT NULL,
    integration_type text NOT NULL,
    base_url text,
    status text DEFAULT 'active'::text NOT NULL,
    configuration jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_sync_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: integration_messages; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.integration_messages (
    id bigint NOT NULL,
    integration_endpoint_id uuid,
    direction text NOT NULL,
    message_type text,
    external_message_id text,
    payload jsonb,
    status text DEFAULT 'pending'::text NOT NULL,
    error_message text,
    attempts integer DEFAULT 0 NOT NULL,
    received_at timestamp with time zone,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: integration_messages_id_seq; Type: SEQUENCE; Schema: hms; Owner: -
--

CREATE SEQUENCE hms.integration_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: integration_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: hms; Owner: -
--

ALTER SEQUENCE hms.integration_messages_id_seq OWNED BY hms.integration_messages.id;


--
-- Name: inventory_batches; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.inventory_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    supplier_id uuid,
    batch_number text,
    lot_number text,
    manufactured_date date,
    expiry_date date,
    unit_cost numeric(14,4),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: inventory_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.inventory_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    item_type text NOT NULL,
    category text,
    unit_of_measure text NOT NULL,
    medication_id uuid,
    reorder_level numeric,
    minimum_level numeric,
    maximum_level numeric,
    track_batch boolean DEFAULT false NOT NULL,
    track_expiry boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT inventory_items_item_type_check CHECK ((item_type = ANY (ARRAY['MEDICATION'::text, 'MEDICAL_SUPPLY'::text, 'CONSUMABLE'::text, 'OTHER'::text])))
);


--
-- Name: inventory_locations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.inventory_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    location_id uuid,
    department_id uuid,
    code text,
    name text NOT NULL,
    inventory_location_type text,
    active boolean DEFAULT true NOT NULL,
    CONSTRAINT inventory_locations_type_check CHECK (((inventory_location_type IS NULL) OR (inventory_location_type = ANY (ARRAY['STORE'::text, 'PHARMACY'::text, 'WARD'::text, 'DEPARTMENT'::text, 'OTHER'::text]))))
);


--
-- Name: invoice_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.invoice_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    encounter_charge_id uuid,
    charge_id uuid,
    description text NOT NULL,
    quantity numeric(12,3) DEFAULT 1 NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    discount_amount numeric(14,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(14,2) DEFAULT 0 NOT NULL,
    line_total numeric(14,2) NOT NULL,
    organization_id uuid NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_invoice_item_totals_check CHECK (((quantity > (0)::numeric) AND (unit_price >= (0)::numeric) AND (discount_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (discount_amount <= round((quantity * unit_price), 2)) AND (line_total = round((((quantity * unit_price) - discount_amount) + tax_amount), 2))))
);


--
-- Name: invoices; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    patient_id uuid,
    encounter_id uuid,
    patient_account_id uuid,
    invoice_number text NOT NULL,
    invoice_date timestamp with time zone DEFAULT now() NOT NULL,
    due_date date,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    subtotal numeric(14,2) DEFAULT 0 NOT NULL,
    discount_amount numeric(14,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(14,2) DEFAULT 0 NOT NULL,
    total_amount numeric(14,2) DEFAULT 0 NOT NULL,
    paid_amount numeric(14,2) DEFAULT 0 NOT NULL,
    balance_amount numeric(14,2) DEFAULT 0 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    finalized_by uuid,
    finalized_at timestamp with time zone,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key text,
    issued_by_user_id uuid,
    cancelled_at timestamp with time zone,
    cancelled_by_user_id uuid,
    cancellation_reason text,
    corrects_invoice_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_invoice_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT billing_invoice_lifecycle_check CHECK ((((status = 'draft'::text) AND (finalized_at IS NULL) AND (cancelled_at IS NULL)) OR ((status = ANY (ARRAY['issued'::text, 'partially_paid'::text, 'paid'::text])) AND (finalized_at IS NOT NULL) AND (finalized_by IS NOT NULL) AND (issued_by_user_id IS NOT NULL) AND (cancelled_at IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_at IS NOT NULL) AND (cancelled_by_user_id IS NOT NULL) AND (length(btrim(COALESCE(cancellation_reason, ''::text))) > 0)) OR ((status = 'void'::text) AND (finalized_at IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancelled_by_user_id IS NOT NULL) AND (length(btrim(COALESCE(cancellation_reason, ''::text))) > 0)))),
    CONSTRAINT billing_invoice_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'partially_paid'::text, 'paid'::text, 'cancelled'::text, 'void'::text]))),
    CONSTRAINT billing_invoice_totals_check CHECK (((subtotal >= (0)::numeric) AND (discount_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (total_amount >= (0)::numeric) AND (discount_amount <= subtotal) AND (total_amount = ((subtotal - discount_amount) + tax_amount)) AND (paid_amount >= (0)::numeric) AND (paid_amount <= total_amount) AND (balance_amount >= (0)::numeric) AND (balance_amount = (total_amount - paid_amount))))
);


--
-- Name: lab_order_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lab_order_id uuid NOT NULL,
    test_id uuid,
    legacy_test_id_snapshot uuid,
    test_was_active_snapshot boolean,
    test_code_snapshot text NOT NULL,
    test_name_snapshot text NOT NULL,
    specimen_type_snapshot text,
    reference_range_snapshot text,
    unit_snapshot text,
    legacy_status_snapshot text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lab_order_items_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text])))
);


--
-- Name: lab_orders; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_request_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    test_id uuid,
    status text DEFAULT 'ordered'::text NOT NULL,
    ordered_at timestamp with time zone DEFAULT now() NOT NULL,
    specimen_required boolean DEFAULT true NOT NULL,
    instructions text,
    submitted_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    CONSTRAINT lab_orders_workflow_status_check CHECK (((status IS NOT NULL) AND (lower(btrim(status)) = ANY (ARRAY['draft'::text, 'ordered'::text, 'submitted'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text]))))
);


--
-- Name: lab_result_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_result_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lab_result_id uuid NOT NULL,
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
    sort_order integer DEFAULT 0
);


--
-- Name: lab_result_versions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_result_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lab_result_id uuid NOT NULL,
    version_number integer NOT NULL,
    snapshot jsonb NOT NULL,
    correction_reason text NOT NULL,
    actor_staff_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lab_result_versions_number_positive CHECK ((version_number > 0))
);


--
-- Name: lab_results; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_results (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lab_order_id uuid NOT NULL,
    specimen_id uuid,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    result_status text DEFAULT 'preliminary'::text NOT NULL,
    result_text text,
    conclusion text,
    performed_by_staff_id uuid,
    verified_by_staff_id uuid,
    resulted_at timestamp with time zone,
    verified_at timestamp with time zone,
    critical_result boolean DEFAULT false NOT NULL,
    critical_notified_at timestamp with time zone,
    critical_notified_to_staff_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lab_order_item_id uuid NOT NULL,
    version_number integer DEFAULT 1 NOT NULL,
    correction_reason text,
    corrected_at timestamp with time zone,
    corrected_by_staff_id uuid,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    critical_notified_by_staff_id uuid,
    critical_notification_method text,
    critical_notification_notes text,
    CONSTRAINT lab_results_critical_final_notification_check CHECK (((result_status IS NOT NULL) AND ((lower(btrim(result_status)) <> ALL (ARRAY['final'::text, 'corrected'::text])) OR ((critical_result IS NOT NULL) AND ((critical_result IS FALSE) OR ((critical_notified_at IS NOT NULL) AND (critical_notified_to_staff_id IS NOT NULL) AND (critical_notified_by_staff_id IS NOT NULL) AND (length(btrim(COALESCE(critical_notification_method, ''::text))) > 0))))))),
    CONSTRAINT lab_results_version_number_check CHECK (((version_number IS NOT NULL) AND (version_number > 0))),
    CONSTRAINT lab_results_workflow_status_check CHECK (((result_status IS NOT NULL) AND (lower(btrim(result_status)) = ANY (ARRAY['draft'::text, 'preliminary'::text, 'final'::text, 'corrected'::text, 'cancelled'::text]))))
);


--
-- Name: lab_test_catalog; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.lab_test_catalog (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    category text,
    specimen_type text,
    unit text,
    reference_range_text text,
    turnaround_minutes integer,
    price numeric(14,2),
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: labor_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.labor_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    antenatal_id uuid,
    labor_number text NOT NULL,
    admitted_at timestamp with time zone DEFAULT now() NOT NULL,
    onset_type text,
    admission_source text,
    gestational_age_weeks numeric,
    cervical_dilation_cm numeric,
    cervical_effacement_percent numeric,
    station text,
    fetal_presentation text,
    fetal_position text,
    membrane_status text,
    rupture_of_membranes_at timestamp with time zone,
    rupture_of_membranes_type text,
    contractions_frequency text,
    contractions_duration text,
    contractions_strength text,
    fetal_heart_rate numeric,
    maternal_bp_systolic numeric,
    maternal_bp_diastolic numeric,
    maternal_temperature numeric,
    maternal_pulse numeric,
    maternal_respiratory_rate numeric,
    pain_score numeric,
    oxytocin_used boolean DEFAULT false NOT NULL,
    oxytocin_details text,
    epidural_used boolean DEFAULT false NOT NULL,
    analgesia_given text,
    fetal_monitoring text,
    labor_progress_summary text,
    complications text,
    labor_plan text,
    expected_delivery_mode text,
    actual_delivery_mode text,
    delivered_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    attending_staff_id uuid,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT labor_dilation_check CHECK (((cervical_dilation_cm IS NULL) OR ((cervical_dilation_cm >= (0)::numeric) AND (cervical_dilation_cm <= (10)::numeric)))),
    CONSTRAINT labor_effacement_check CHECK (((cervical_effacement_percent IS NULL) OR ((cervical_effacement_percent >= (0)::numeric) AND (cervical_effacement_percent <= (100)::numeric)))),
    CONSTRAINT labor_fhr_check CHECK (((fetal_heart_rate IS NULL) OR (fetal_heart_rate > (0)::numeric)))
);


--
-- Name: TABLE labor_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.labor_records IS '24B — Labor and delivery-progress records';


--
-- Name: leave_requests; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.leave_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    leave_type text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    reason text,
    status text DEFAULT 'requested'::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_by_staff_id uuid,
    approved_at timestamp with time zone,
    rejection_reason text
);


--
-- Name: locations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    department_id uuid,
    parent_location_id uuid,
    code text,
    name text NOT NULL,
    location_type text NOT NULL,
    floor text,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: login_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.login_events (
    id bigint NOT NULL,
    user_id uuid,
    event_type text NOT NULL,
    success boolean NOT NULL,
    ip_address inet,
    user_agent text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: login_events_id_seq; Type: SEQUENCE; Schema: hms; Owner: -
--

CREATE SEQUENCE hms.login_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: login_events_id_seq; Type: SEQUENCE OWNED BY; Schema: hms; Owner: -
--

ALTER SEQUENCE hms.login_events_id_seq OWNED BY hms.login_events.id;


--
-- Name: medication_administration_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.medication_administration_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_administration_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT medication_administration_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT medication_administration_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: medication_administrations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.medication_administrations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_request_id uuid,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    administered_by_staff_id uuid,
    administered_at timestamp with time zone NOT NULL,
    dose_quantity numeric,
    dose_unit text,
    route text,
    site text,
    status text DEFAULT 'completed'::text NOT NULL,
    not_given_reason text,
    note text,
    scheduled_at timestamp with time zone
);


--
-- Name: medication_dispenses; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.medication_dispenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_request_id uuid,
    patient_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    encounter_id uuid,
    dispensed_by_staff_id uuid,
    dispensed_at timestamp with time zone DEFAULT now() NOT NULL,
    quantity numeric NOT NULL,
    unit text,
    days_supply integer,
    lot_number text,
    expiry_date date,
    instructions text,
    status text DEFAULT 'completed'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: medication_requests; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.medication_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    medication_id uuid NOT NULL,
    prescription_number text,
    status text DEFAULT 'active'::text NOT NULL,
    intent text DEFAULT 'order'::text NOT NULL,
    priority text,
    requested_by_staff_id uuid,
    authored_at timestamp with time zone DEFAULT now() NOT NULL,
    dose_text text,
    dose_quantity numeric,
    dose_unit text,
    route text,
    frequency_text text,
    frequency_per_day numeric,
    duration_days integer,
    quantity_prescribed numeric,
    refills_allowed integer DEFAULT 0,
    start_at timestamp with time zone,
    end_at timestamp with time zone,
    as_needed boolean DEFAULT false NOT NULL,
    as_needed_reason text,
    instructions text,
    reason text,
    discontinued_at timestamp with time zone,
    discontinued_by_staff_id uuid,
    discontinuation_reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: medications; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.medications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    generic_name text NOT NULL,
    brand_name text,
    dosage_form text,
    strength text,
    route text,
    manufacturer text,
    controlled_class text,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: newborn_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.newborn_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    mother_patient_id uuid NOT NULL,
    newborn_patient_id uuid,
    encounter_id uuid,
    delivery_id uuid,
    labor_id uuid,
    newborn_number text NOT NULL,
    birth_order integer,
    sex_at_birth text,
    birth_at timestamp with time zone NOT NULL,
    gestational_age_weeks numeric,
    gestational_age_days integer,
    birth_weight_g numeric,
    birth_length_cm numeric,
    head_circumference_cm numeric,
    apgar_1_minute integer,
    apgar_5_minute integer,
    apgar_10_minute integer,
    presentation text,
    delivery_mode text,
    resuscitation_required boolean DEFAULT false NOT NULL,
    resuscitation_summary text,
    respiratory_status text,
    cardiovascular_status text,
    neurological_status text,
    temperature numeric,
    heart_rate numeric,
    respiratory_rate numeric,
    oxygen_saturation numeric,
    feeding_method text,
    feeding_status text,
    glucose_mmol_l numeric,
    vitamin_k_given boolean,
    eye_prophylaxis_given boolean,
    immunizations_given text,
    congenital_anomalies text,
    birth_injuries text,
    infection_risk text,
    maternal_complications text,
    newborn_condition text,
    nicu_required boolean DEFAULT false NOT NULL,
    nicu_reason text,
    newborn_location_id uuid,
    attending_staff_id uuid,
    pediatric_staff_id uuid,
    discharge_at timestamp with time zone,
    discharge_destination text,
    discharge_instructions text,
    status text DEFAULT 'active'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT newborn_apgar_10_check CHECK (((apgar_10_minute IS NULL) OR ((apgar_10_minute >= 0) AND (apgar_10_minute <= 10)))),
    CONSTRAINT newborn_apgar_1_check CHECK (((apgar_1_minute IS NULL) OR ((apgar_1_minute >= 0) AND (apgar_1_minute <= 10)))),
    CONSTRAINT newborn_apgar_5_check CHECK (((apgar_5_minute IS NULL) OR ((apgar_5_minute >= 0) AND (apgar_5_minute <= 10)))),
    CONSTRAINT newborn_birth_order_check CHECK (((birth_order IS NULL) OR (birth_order >= 1))),
    CONSTRAINT newborn_head_check CHECK (((head_circumference_cm IS NULL) OR (head_circumference_cm > (0)::numeric))),
    CONSTRAINT newborn_length_check CHECK (((birth_length_cm IS NULL) OR (birth_length_cm > (0)::numeric))),
    CONSTRAINT newborn_oxygen_check CHECK (((oxygen_saturation IS NULL) OR ((oxygen_saturation >= (0)::numeric) AND (oxygen_saturation <= (100)::numeric)))),
    CONSTRAINT newborn_weight_check CHECK (((birth_weight_g IS NULL) OR (birth_weight_g > (0)::numeric)))
);


--
-- Name: TABLE newborn_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.newborn_records IS '24E — Newborn birth and immediate care records';


--
-- Name: notifications; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    recipient_user_id uuid,
    recipient_department_id uuid,
    patient_id uuid,
    encounter_id uuid,
    notification_type text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    priority text,
    channel text DEFAULT 'in_app'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    scheduled_at timestamp with time zone,
    sent_at timestamp with time zone,
    read_at timestamp with time zone,
    reference_type text,
    reference_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: number_sequences; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.number_sequences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    sequence_key text NOT NULL,
    prefix text,
    next_value bigint DEFAULT 1 NOT NULL,
    padding integer DEFAULT 6 NOT NULL,
    reset_period text,
    last_reset_at timestamp with time zone
);


--
-- Name: nursing_assessment_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_assessment_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assessment_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_assessment_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT nursing_assessment_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: nursing_assessments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    admission_id uuid,
    assessment_type text,
    assessed_by_staff_id uuid NOT NULL,
    assessed_at timestamp with time zone DEFAULT now() NOT NULL,
    summary text,
    fall_risk text,
    pressure_injury_risk text,
    nutrition_risk text,
    mobility_status text,
    care_needs text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    workflow_status text DEFAULT 'draft'::text,
    finalized_at timestamp with time zone,
    finalized_by_staff_id uuid,
    CONSTRAINT nursing_assessments_finalization_check CHECK (((workflow_status <> 'final'::text) OR ((finalized_at IS NOT NULL) AND (finalized_by_staff_id IS NOT NULL)))),
    CONSTRAINT nursing_assessments_workflow_status_check CHECK (((workflow_status IS NULL) OR (workflow_status = ANY (ARRAY['draft'::text, 'final'::text, 'corrected'::text]))))
);


--
-- Name: nursing_fluid_entries; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_fluid_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    admission_id uuid,
    flow_type text NOT NULL,
    category text NOT NULL,
    amount numeric NOT NULL,
    unit text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    recorded_by_user_id uuid NOT NULL,
    recorded_by_staff_id uuid NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_fluid_entries_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT nursing_fluid_entries_category_check CHECK ((category = ANY (ARRAY['oral'::text, 'iv'::text, 'enteral'::text, 'urine'::text, 'drain'::text, 'other'::text]))),
    CONSTRAINT nursing_fluid_entries_check CHECK ((((flow_type = 'intake'::text) AND (category = ANY (ARRAY['oral'::text, 'iv'::text, 'enteral'::text, 'other'::text]))) OR ((flow_type = 'output'::text) AND (category = ANY (ARRAY['urine'::text, 'drain'::text, 'other'::text]))))),
    CONSTRAINT nursing_fluid_entries_flow_type_check CHECK ((flow_type = ANY (ARRAY['intake'::text, 'output'::text]))),
    CONSTRAINT nursing_fluid_entries_unit_check CHECK (((length(btrim(unit)) >= 1) AND (length(btrim(unit)) <= 40)))
);


--
-- Name: nursing_fluid_entry_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_fluid_entry_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    version_number integer NOT NULL,
    replacement_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_fluid_entry_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT nursing_fluid_entry_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: nursing_observation_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_observation_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    observation_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_observation_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT nursing_observation_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: nursing_task_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_task_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    task_id uuid NOT NULL,
    event_type text NOT NULL,
    from_status text,
    to_status text,
    previous_assignee_staff_id uuid,
    next_assignee_staff_id uuid,
    actor_user_id uuid NOT NULL,
    actor_staff_id uuid NOT NULL,
    reason text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_task_events_event_type_check CHECK ((event_type = ANY (ARRAY['created'::text, 'assigned'::text, 'reassigned'::text, 'started'::text, 'completed'::text, 'cancelled'::text, 'dispositioned'::text]))),
    CONSTRAINT nursing_task_events_from_status_check CHECK (((from_status IS NULL) OR (from_status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text])))),
    CONSTRAINT nursing_task_events_to_status_check CHECK (((to_status IS NULL) OR (to_status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text]))))
);


--
-- Name: nursing_tasks; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    assigned_to_staff_id uuid,
    created_by_staff_id uuid,
    task_type text NOT NULL,
    description text NOT NULL,
    priority text,
    status text DEFAULT 'pending'::text NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    result_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    admission_id uuid,
    CONSTRAINT nursing_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text])))
);


--
-- Name: nursing_wound_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_wound_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    admission_id uuid,
    wound_identifier text NOT NULL,
    location text NOT NULL,
    assessment text,
    dimensions jsonb,
    appearance text,
    dressing_intervention text,
    status text NOT NULL,
    assessed_by_user_id uuid NOT NULL,
    assessed_by_staff_id uuid NOT NULL,
    assessed_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_wound_records_location_check CHECK (((length(btrim(location)) >= 1) AND (length(btrim(location)) <= 200))),
    CONSTRAINT nursing_wound_records_status_check CHECK ((status = ANY (ARRAY['active'::text, 'healing'::text, 'resolved'::text]))),
    CONSTRAINT nursing_wound_records_wound_identifier_check CHECK (((length(btrim(wound_identifier)) >= 1) AND (length(btrim(wound_identifier)) <= 100)))
);


--
-- Name: nursing_wound_revisions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.nursing_wound_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    wound_record_id uuid NOT NULL,
    version_number integer NOT NULL,
    prior_state jsonb NOT NULL,
    correction_reason text NOT NULL,
    changed_by_user_id uuid NOT NULL,
    changed_by_staff_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT nursing_wound_revisions_correction_reason_check CHECK ((length(btrim(correction_reason)) > 0)),
    CONSTRAINT nursing_wound_revisions_version_number_check CHECK ((version_number > 0))
);


--
-- Name: observations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.observations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    requested_service_id uuid,
    code_system text,
    code text,
    name text NOT NULL,
    category text,
    value_numeric numeric,
    value_text text,
    value_boolean boolean,
    value_datetime timestamp with time zone,
    unit text,
    reference_range_low numeric,
    reference_range_high numeric,
    interpretation text,
    status text DEFAULT 'final'::text NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    recorded_by uuid,
    body_site text,
    method text,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: operating_theatre_sessions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.operating_theatre_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    theatre_location_id uuid,
    surgery_request_id uuid,
    procedure_id uuid,
    patient_id uuid,
    encounter_id uuid,
    session_number text NOT NULL,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    actual_start_at timestamp with time zone,
    actual_end_at timestamp with time zone,
    operating_department_id uuid,
    lead_surgeon_staff_id uuid,
    assistant_staff_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    anesthetist_staff_id uuid,
    circulating_nurse_staff_id uuid,
    scrub_nurse_staff_id uuid,
    procedure_name text,
    planned_procedure text,
    theatre_type text,
    urgency text,
    priority text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    cancellation_reason text,
    delay_reason text,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operating_theatre_sessions_actual_times_check CHECK (((actual_end_at IS NULL) OR (actual_start_at IS NULL) OR (actual_end_at >= actual_start_at))),
    CONSTRAINT operating_theatre_sessions_times_check CHECK (((scheduled_end_at IS NULL) OR (scheduled_start_at IS NULL) OR (scheduled_end_at >= scheduled_start_at)))
);


--
-- Name: TABLE operating_theatre_sessions; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.operating_theatre_sessions IS '21C — Operating theatre scheduling and operative sessions';


--
-- Name: organizations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_organization_id uuid,
    name text NOT NULL,
    legal_name text,
    organization_type text DEFAULT 'hospital'::text NOT NULL,
    registration_number text,
    tax_number text,
    phone text,
    email text,
    website text,
    timezone text DEFAULT 'Africa/Mogadishu'::text NOT NULL,
    default_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_accounts; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    account_number text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    credit_limit numeric(14,2),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_account_credit_nonnegative_check CHECK (((credit_limit IS NULL) OR (credit_limit >= (0)::numeric))),
    CONSTRAINT billing_account_status_check CHECK ((status = ANY (ARRAY['active'::text, 'on_hold'::text, 'closed'::text])))
);


--
-- Name: patient_addresses; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_addresses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    address_type text,
    line1 text,
    line2 text,
    district text,
    city text,
    region text,
    country_code character(2),
    postal_code text,
    is_primary boolean DEFAULT false NOT NULL,
    valid_from date,
    valid_until date,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_contacts; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    contact_type text NOT NULL,
    contact_value text NOT NULL,
    label text,
    is_primary boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_coverages; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_coverages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    policy_number text,
    member_number text,
    plan_name text,
    valid_from date,
    valid_to date,
    coverage_percent numeric(5,2),
    status text DEFAULT 'active'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    organization_id uuid NOT NULL,
    group_number text,
    subscriber_name text,
    subscriber_relationship text,
    priority text DEFAULT 'primary'::text NOT NULL,
    coverage_type text,
    copay_amount numeric(14,2),
    deductible_amount numeric(14,2),
    coinsurance_percent numeric(5,2),
    annual_limit numeric(14,2),
    created_by_user_id uuid,
    updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT patient_coverages_dates_check CHECK (((valid_to IS NULL) OR (valid_from IS NULL) OR (valid_from <= valid_to))),
    CONSTRAINT patient_coverages_percent_check CHECK ((((coverage_percent IS NULL) OR ((coverage_percent >= (0)::numeric) AND (coverage_percent <= (100)::numeric))) AND ((coinsurance_percent IS NULL) OR ((coinsurance_percent >= (0)::numeric) AND (coinsurance_percent <= (100)::numeric))) AND ((copay_amount IS NULL) OR (copay_amount >= (0)::numeric)) AND ((deductible_amount IS NULL) OR (deductible_amount >= (0)::numeric)) AND ((annual_limit IS NULL) OR (annual_limit >= (0)::numeric)))),
    CONSTRAINT patient_coverages_priority_check CHECK ((priority = ANY (ARRAY['primary'::text, 'secondary'::text, 'tertiary'::text]))),
    CONSTRAINT patient_coverages_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'expired'::text, 'cancelled'::text])))
);


--
-- Name: patient_flags; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    flag_type text NOT NULL,
    severity text,
    title text NOT NULL,
    details text,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone,
    active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_identifiers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    identifier_type text NOT NULL,
    identifier_value text NOT NULL,
    issuer text,
    valid_from date,
    valid_until date,
    is_primary boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_preferences; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_preferences (
    patient_id uuid NOT NULL,
    communication_language text,
    communication_method text,
    accessibility_needs text,
    religious_or_cultural_notes text,
    privacy_notes text,
    consent_to_sms boolean,
    consent_to_email boolean,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_related_people; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_related_people (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    relationship_type text NOT NULL,
    full_name text NOT NULL,
    phone text,
    email text,
    address text,
    is_emergency_contact boolean DEFAULT false NOT NULL,
    is_guardian boolean DEFAULT false NOT NULL,
    is_next_of_kin boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_report_actions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_report_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    action_type text NOT NULL,
    status_from text,
    status_to text,
    note text,
    performed_by_user_id uuid,
    performed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_reports; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    patient_id uuid,
    encounter_id uuid,
    report_number text NOT NULL,
    report_type text NOT NULL,
    category text,
    subject text NOT NULL,
    description text NOT NULL,
    severity text,
    anonymous boolean DEFAULT false NOT NULL,
    submitted_by_name text,
    submitted_by_contact text,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_department_id uuid,
    assigned_to_user_id uuid,
    status text DEFAULT 'submitted'::text NOT NULL,
    due_at timestamp with time zone,
    resolved_at timestamp with time zone,
    closed_at timestamp with time zone,
    resolution_summary text,
    management_visible boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: patient_transfers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    admission_id uuid,
    transfer_number text NOT NULL,
    transfer_type text NOT NULL,
    priority text,
    from_facility_id uuid,
    to_facility_id uuid,
    from_department_id uuid,
    to_department_id uuid,
    from_location_id uuid,
    to_location_id uuid,
    from_bed_id uuid,
    to_bed_id uuid,
    requested_by_staff_id uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text NOT NULL,
    clinical_summary text,
    transport_requirements text,
    status text DEFAULT 'requested'::text NOT NULL,
    accepted_by_staff_id uuid,
    accepted_at timestamp with time zone,
    departed_at timestamp with time zone,
    arrived_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    external_destination_name text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patient_user_links; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patient_user_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    relationship_type text DEFAULT 'self'::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: patients; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.patients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    medical_record_number text NOT NULL,
    first_name text NOT NULL,
    middle_name text,
    last_name text,
    preferred_name text,
    sex_at_birth text,
    gender_identity text,
    date_of_birth date,
    date_of_birth_estimated boolean DEFAULT false NOT NULL,
    marital_status text,
    nationality text,
    occupation text,
    preferred_language text,
    blood_group text,
    rhesus_factor text,
    deceased boolean DEFAULT false NOT NULL,
    deceased_at timestamp with time zone,
    photo_storage_path text,
    status text DEFAULT 'active'::text NOT NULL,
    merged_into_patient_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.payers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    name text NOT NULL,
    payer_type text,
    phone text,
    email text,
    address text,
    active boolean DEFAULT true NOT NULL,
    provider_code text,
    contact_person text,
    payer_identifier text,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payers_code_nonempty_check CHECK (((provider_code IS NULL) OR (length(btrim(provider_code)) > 0)))
);


--
-- Name: payment_allocations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.payment_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    amount numeric(14,2) NOT NULL,
    organization_id uuid NOT NULL,
    idempotency_key text,
    created_by_user_id uuid,
    allocated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_allocation_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: payments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    patient_id uuid,
    invoice_id uuid,
    payment_number text NOT NULL,
    payment_method text NOT NULL,
    provider_reference text,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    amount numeric(14,2) NOT NULL,
    status text DEFAULT 'completed'::text NOT NULL,
    received_by_user_id uuid,
    paid_at timestamp with time zone DEFAULT now() NOT NULL,
    reversed_at timestamp with time zone,
    reversal_reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key text,
    created_by_user_id uuid,
    reversed_by_user_id uuid,
    CONSTRAINT billing_payment_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT billing_payment_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT billing_payment_method_check CHECK ((payment_method = ANY (ARRAY['cash'::text, 'card'::text, 'bank_transfer'::text, 'mobile_money'::text, 'other'::text]))),
    CONSTRAINT billing_payment_reversal_check CHECK ((((status = 'completed'::text) AND (reversed_at IS NULL) AND (reversal_reason IS NULL)) OR ((status = 'reversed'::text) AND (reversed_at IS NOT NULL) AND (reversed_by_user_id IS NOT NULL) AND (length(btrim(COALESCE(reversal_reason, ''::text))) > 0)))),
    CONSTRAINT billing_payment_status_check CHECK ((status = ANY (ARRAY['completed'::text, 'reversed'::text])))
);


--
-- Name: permissions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    module text NOT NULL,
    description text
);


--
-- Name: postpartum_records; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.postpartum_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    antenatal_id uuid,
    labor_id uuid,
    delivery_id uuid,
    postpartum_number text NOT NULL,
    assessed_at timestamp with time zone DEFAULT now() NOT NULL,
    postpartum_day integer,
    assessed_by_staff_id uuid,
    maternal_condition text,
    blood_pressure_systolic numeric,
    blood_pressure_diastolic numeric,
    pulse numeric,
    temperature numeric,
    respiratory_rate numeric,
    pain_score numeric,
    bleeding_status text,
    lochia_status text,
    uterine_involution text,
    perineal_status text,
    cesarean_wound_status text,
    breast_status text,
    breastfeeding_status text,
    bladder_status text,
    bowel_status text,
    mobility_status text,
    emotional_status text,
    depression_screening text,
    contraception_counseling text,
    discharge_medications text,
    discharge_instructions text,
    danger_signs_education text,
    newborn_care_education text,
    follow_up_plan text,
    discharge_criteria text,
    discharge_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    complications text,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT postpartum_day_check CHECK (((postpartum_day IS NULL) OR (postpartum_day >= 0)))
);


--
-- Name: TABLE postpartum_records; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.postpartum_records IS '24D — Maternal postpartum care records';


--
-- Name: price_list_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.price_list_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    price_list_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    price numeric(14,2) NOT NULL,
    organization_id uuid NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_price_list_item_nonnegative_check CHECK ((price >= (0)::numeric))
);


--
-- Name: price_lists; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.price_lists (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    name text NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    effective_from date,
    effective_to date,
    active boolean DEFAULT true NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_price_list_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT billing_price_list_date_check CHECK (((effective_to IS NULL) OR (effective_from IS NULL) OR (effective_to >= effective_from)))
);


--
-- Name: procedures; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.procedures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    service_request_id uuid,
    code_system text,
    code text,
    name text NOT NULL,
    status text DEFAULT 'completed'::text NOT NULL,
    performed_start timestamp with time zone,
    performed_end timestamp with time zone,
    performer_staff_id uuid,
    location_id uuid,
    reason text,
    outcome text,
    complications text,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: procurement_document_counters; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.procurement_document_counters (
    organization_id uuid NOT NULL,
    document_type text NOT NULL,
    period text NOT NULL,
    last_value bigint NOT NULL,
    CONSTRAINT procurement_document_counters_document_type_check CHECK ((document_type = ANY (ARRAY['PO'::text, 'GR'::text]))),
    CONSTRAINT procurement_document_counters_last_value_check CHECK ((last_value > 0)),
    CONSTRAINT procurement_document_counters_period_check CHECK ((period ~ '^[0-9]{6}$'::text))
);


--
-- Name: provider_schedules; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.provider_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    department_id uuid,
    location_id uuid,
    weekday smallint,
    starts_time time without time zone,
    ends_time time without time zone,
    effective_from date,
    effective_to date,
    slot_minutes integer,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: public_report_actions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    investigation_id uuid,
    action_number character varying(100),
    action_type character varying(50),
    action_description text NOT NULL,
    responsible_department_id uuid,
    responsible_staff_id uuid,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    verified_at timestamp with time zone,
    verified_by uuid,
    verification_notes text,
    status character varying(40) DEFAULT 'planned'::character varying NOT NULL,
    effectiveness character varying(40),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    assigned_department_id uuid,
    assigned_staff_id uuid,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    unassigned_at timestamp with time zone,
    reason text,
    status character varying(30) DEFAULT 'active'::character varying NOT NULL,
    notes text
);


--
-- Name: public_report_attachments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    document_id uuid,
    attachment_type character varying(50),
    description text,
    uploaded_by uuid,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    is_visible_to_reporter boolean DEFAULT false NOT NULL,
    is_confidential boolean DEFAULT false NOT NULL
);


--
-- Name: public_report_categories; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(100) NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    parent_category_id uuid,
    default_priority character varying(30),
    default_department_id uuid,
    requires_investigation boolean DEFAULT false NOT NULL,
    requires_management_review boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_communications; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_communications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    communication_datetime timestamp with time zone DEFAULT now() NOT NULL,
    communication_type character varying(50),
    direction character varying(30),
    sender_user_id uuid,
    recipient_name character varying(200),
    recipient_contact character varying(200),
    message text,
    visible_to_reporter boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_followups; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_followups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid,
    recurring_issue_id uuid,
    followup_date timestamp with time zone NOT NULL,
    conducted_by uuid,
    method character varying(50),
    findings text,
    issue_resolved boolean,
    issue_recurred boolean,
    new_report_id uuid,
    action_required boolean DEFAULT false NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT public_report_followups_check CHECK (((report_id IS NOT NULL) OR (recurring_issue_id IS NOT NULL)))
);


--
-- Name: public_report_investigations; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_investigations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    investigation_number character varying(100),
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    lead_investigator_id uuid,
    investigation_type character varying(50),
    scope text,
    findings text,
    root_cause text,
    contributing_factors text,
    evidence_summary text,
    risk_assessment text,
    conclusion text,
    status character varying(40) DEFAULT 'open'::character varying NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_parties; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_parties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    party_type character varying(50) NOT NULL,
    patient_id uuid,
    staff_id uuid,
    department_id uuid,
    name character varying(200),
    contact character varying(200),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_relationships; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_relationships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    related_report_id uuid NOT NULL,
    relationship_type character varying(50) NOT NULL,
    confidence numeric(5,2),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT public_report_relationships_check CHECK ((report_id <> related_report_id))
);


--
-- Name: public_report_reviews; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid,
    recurring_issue_id uuid,
    reviewer_user_id uuid,
    reviewer_role_id uuid,
    review_level character varying(50) NOT NULL,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    decision character varying(50),
    findings text,
    instructions text,
    requested_action text,
    deadline timestamp with time zone,
    confidential boolean DEFAULT false NOT NULL,
    notes text,
    CONSTRAINT public_report_reviews_check CHECK (((report_id IS NOT NULL) OR (recurring_issue_id IS NOT NULL)))
);


--
-- Name: public_report_sources; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_sources (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(50) NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL
);


--
-- Name: public_report_status_history; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_status_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    old_status character varying(50),
    new_status character varying(50) NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_by uuid,
    reason text,
    notes text
);


--
-- Name: public_report_tag_links; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_tag_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    tag_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: public_report_tags; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_report_tags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL
);


--
-- Name: public_reports; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.public_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    facility_id uuid,
    department_id uuid,
    patient_id uuid,
    encounter_id uuid,
    category_id uuid,
    source_id uuid,
    report_number character varying(100) NOT NULL,
    report_type character varying(50) NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    channel character varying(50),
    reporter_type character varying(50),
    reporter_name character varying(200),
    reporter_contact character varying(200),
    reporter_email character varying(200),
    is_anonymous boolean DEFAULT false NOT NULL,
    subject character varying(500) NOT NULL,
    description text NOT NULL,
    incident_datetime timestamp with time zone,
    incident_location text,
    severity character varying(30),
    priority character varying(30),
    patient_safety_risk boolean DEFAULT false NOT NULL,
    immediate_danger boolean DEFAULT false NOT NULL,
    requested_action text,
    preferred_response_method character varying(50),
    status character varying(50) DEFAULT 'submitted'::character varying NOT NULL,
    assigned_department_id uuid,
    assigned_staff_id uuid,
    assigned_at timestamp with time zone,
    due_at timestamp with time zone,
    acknowledged_at timestamp with time zone,
    resolved_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_by uuid,
    closure_reason text,
    management_review_required boolean DEFAULT false NOT NULL,
    management_reviewed_at timestamp with time zone,
    management_reviewed_by uuid,
    ministry_review_required boolean DEFAULT false NOT NULL,
    confidential boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: purchase_order_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.purchase_order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    quantity numeric NOT NULL,
    unit_cost numeric(14,4) NOT NULL,
    discount_amount numeric(14,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(14,2) DEFAULT 0 NOT NULL,
    line_total numeric(14,2) NOT NULL,
    organization_id uuid NOT NULL,
    quantity_received numeric DEFAULT 0 NOT NULL,
    item_code_snapshot text NOT NULL,
    item_name_snapshot text NOT NULL,
    unit_snapshot text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT purchase_order_items_amounts_check CHECK (((quantity > (0)::numeric) AND (quantity_received >= (0)::numeric) AND (quantity_received <= quantity) AND (unit_cost >= (0)::numeric) AND (discount_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (line_total >= (0)::numeric) AND (discount_amount <= round((quantity * unit_cost), 2)) AND (quantity = round(quantity, 3)) AND (unit_cost = round(unit_cost, 2)) AND (discount_amount = round(discount_amount, 2)) AND (tax_amount = round(tax_amount, 2)) AND (line_total = round(line_total, 2))))
);


--
-- Name: purchase_orders; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.purchase_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    po_number text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    ordered_at timestamp with time zone NOT NULL,
    expected_at timestamp with time zone,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    subtotal numeric(14,2) DEFAULT 0 NOT NULL,
    discount_amount numeric(14,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(14,2) DEFAULT 0 NOT NULL,
    total_amount numeric(14,2) DEFAULT 0 NOT NULL,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    notes text,
    department_id uuid,
    submitted_by_user_id uuid,
    submitted_at timestamp with time zone,
    rejected_by_user_id uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    cancelled_by_user_id uuid,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT purchase_orders_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT purchase_orders_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'approved'::text, 'partially_received'::text, 'received'::text, 'rejected'::text, 'cancelled'::text]))),
    CONSTRAINT purchase_orders_totals_nonnegative_check CHECK (((subtotal >= (0)::numeric) AND (discount_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (total_amount >= (0)::numeric)))
);


--
-- Name: queue_entries; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.queue_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    queue_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    appointment_id uuid,
    encounter_id uuid,
    ticket_number text,
    priority text,
    status text DEFAULT 'waiting'::text NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    called_at timestamp with time zone,
    service_started_at timestamp with time zone,
    completed_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: queues; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.queues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    department_id uuid,
    location_id uuid,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: recurring_issue_actions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.recurring_issue_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recurring_issue_id uuid NOT NULL,
    action_type character varying(50),
    description text NOT NULL,
    responsible_department_id uuid,
    responsible_staff_id uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    verified_at timestamp with time zone,
    verified_by uuid,
    effectiveness character varying(40),
    status character varying(40) DEFAULT 'planned'::character varying NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: recurring_issue_cases; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.recurring_issue_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    facility_id uuid,
    department_id uuid,
    category_id uuid,
    issue_number character varying(100) NOT NULL,
    title character varying(500) NOT NULL,
    description text,
    detection_method character varying(50),
    detected_at timestamp with time zone DEFAULT now() NOT NULL,
    detected_by uuid,
    occurrence_count integer DEFAULT 0 NOT NULL,
    first_report_at timestamp with time zone,
    latest_report_at timestamp with time zone,
    severity character varying(30),
    priority character varying(30),
    root_cause text,
    systemic_issue boolean DEFAULT false NOT NULL,
    management_attention_required boolean DEFAULT false NOT NULL,
    ministry_attention_required boolean DEFAULT false NOT NULL,
    status character varying(40) DEFAULT 'open'::character varying NOT NULL,
    owner_department_id uuid,
    owner_staff_id uuid,
    resolved_at timestamp with time zone,
    resolution_summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: recurring_issue_reports; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.recurring_issue_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recurring_issue_id uuid NOT NULL,
    report_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    added_by uuid,
    relationship_notes text
);


--
-- Name: recurring_report_candidates; Type: VIEW; Schema: hms; Owner: -
--

CREATE VIEW hms.recurring_report_candidates AS
 SELECT facility_id,
    department_id,
    category_id,
    count(*) AS report_count,
    min(submitted_at) AS first_report_at,
    max(submitted_at) AS latest_report_at,
    count(*) FILTER (WHERE ((severity)::text = ANY ((ARRAY['high'::character varying, 'critical'::character varying])::text[]))) AS serious_report_count
   FROM hms.public_reports pr
  WHERE ((status)::text <> ALL ((ARRAY['rejected'::character varying, 'withdrawn'::character varying])::text[]))
  GROUP BY facility_id, department_id, category_id
 HAVING (count(*) >= 3);


--
-- Name: reference_codes; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.reference_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code_system text NOT NULL,
    code text NOT NULL,
    display text NOT NULL,
    description text,
    parent_id uuid,
    active boolean DEFAULT true NOT NULL,
    external_system text,
    external_code text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: referrals; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.referrals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    service_request_id uuid,
    referral_type text,
    from_department_id uuid,
    to_department_id uuid,
    to_organization_name text,
    referred_by_staff_id uuid,
    reason text NOT NULL,
    priority text,
    status text DEFAULT 'requested'::text NOT NULL,
    referred_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    completed_at timestamp with time zone,
    notes text
);


--
-- Name: refunds; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    amount numeric(14,2) NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    requested_by uuid,
    approved_by uuid,
    processed_by uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_at timestamp with time zone,
    processed_at timestamp with time zone,
    organization_id uuid NOT NULL,
    idempotency_key text,
    rejected_by_user_id uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    invoice_id uuid,
    CONSTRAINT billing_refund_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT billing_refund_lifecycle_check CHECK ((((status = 'requested'::text) AND (requested_by IS NOT NULL) AND (approved_by IS NULL) AND (processed_by IS NULL) AND (rejected_by_user_id IS NULL)) OR ((status = 'approved'::text) AND (requested_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (approved_at IS NOT NULL) AND (processed_by IS NULL) AND (rejected_by_user_id IS NULL)) OR ((status = 'rejected'::text) AND (requested_by IS NOT NULL) AND (rejected_by_user_id IS NOT NULL) AND (rejected_at IS NOT NULL) AND (length(btrim(COALESCE(rejection_reason, ''::text))) > 0)) OR ((status = 'processed'::text) AND (requested_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (approved_at IS NOT NULL) AND (processed_by IS NOT NULL) AND (processed_at IS NOT NULL)))),
    CONSTRAINT billing_refund_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'processed'::text])))
);


--
-- Name: report_definitions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.report_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    module text,
    description text,
    query_key text,
    parameter_schema jsonb DEFAULT '{}'::jsonb NOT NULL,
    allowed_role_codes text[],
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: report_runs; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.report_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_definition_id uuid NOT NULL,
    requested_by_user_id uuid,
    parameters jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    output_storage_path text,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: reporting_authorities; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.reporting_authorities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    name character varying(250) NOT NULL,
    authority_type character varying(100),
    code character varying(100),
    contact_email character varying(200),
    contact_phone character varying(100),
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: role_permissions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.role_permissions (
    role_id uuid NOT NULL,
    permission_id uuid NOT NULL
);


--
-- Name: roles; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    code text NOT NULL,
    name text NOT NULL,
    description text,
    is_system_role boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: rooms; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.rooms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ward_id uuid NOT NULL,
    location_id uuid,
    room_number text NOT NULL,
    room_type text,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: service_requests; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.service_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    request_number text NOT NULL,
    request_type text NOT NULL,
    category text,
    service_code text,
    service_name text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    intent text DEFAULT 'order'::text NOT NULL,
    priority text,
    requested_by_staff_id uuid,
    requested_department_id uuid,
    performer_department_id uuid,
    performer_staff_id uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_at timestamp with time zone,
    reason text,
    clinical_information text,
    instructions text,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: specimens; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.specimens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid,
    lab_order_id uuid,
    accession_number text,
    specimen_type text NOT NULL,
    body_site text,
    collected_by_staff_id uuid,
    collected_at timestamp with time zone,
    received_by_staff_id uuid,
    received_at timestamp with time zone,
    status text DEFAULT 'pending'::text NOT NULL,
    rejection_reason text,
    container_type text,
    volume text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    processing_by_staff_id uuid,
    processing_at timestamp with time zone,
    processed_by_staff_id uuid,
    processed_at timestamp with time zone,
    rejected_by_staff_id uuid,
    rejected_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT specimens_rejection_reason_check CHECK (((status IS NOT NULL) AND ((lower(btrim(status)) <> 'rejected'::text) OR (length(TRIM(BOTH FROM COALESCE(rejection_reason, ''::text))) > 0)))),
    CONSTRAINT specimens_workflow_status_check CHECK (((status IS NOT NULL) AND (lower(btrim(status)) = ANY (ARRAY['pending'::text, 'collected'::text, 'received'::text, 'processing'::text, 'processed'::text, 'rejected'::text]))))
);


--
-- Name: staff; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid,
    employee_number text,
    first_name text NOT NULL,
    middle_name text,
    last_name text,
    display_name text,
    sex_at_birth text,
    date_of_birth date,
    phone text,
    email text,
    national_id text,
    passport_number text,
    hire_date date,
    termination_date date,
    employment_status text DEFAULT 'active'::text NOT NULL,
    professional_title text,
    license_number text,
    license_expiry_date date,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_department_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.staff_department_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    department_id uuid NOT NULL,
    job_title text,
    is_primary boolean DEFAULT false NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_shifts; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.staff_shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    department_id uuid,
    location_id uuid,
    shift_type text,
    scheduled_start timestamp with time zone NOT NULL,
    scheduled_end timestamp with time zone NOT NULL,
    actual_start timestamp with time zone,
    actual_end timestamp with time zone,
    status text DEFAULT 'scheduled'::text NOT NULL,
    notes text
);


--
-- Name: stock_balances; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.stock_balances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    inventory_location_id uuid NOT NULL,
    batch_id uuid,
    quantity_on_hand numeric DEFAULT 0 NOT NULL,
    quantity_reserved numeric DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stock_balances_nonnegative_check CHECK (((quantity_on_hand >= (0)::numeric) AND (quantity_reserved >= (0)::numeric) AND (quantity_reserved <= quantity_on_hand)))
);


--
-- Name: stock_requisition_items; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.stock_requisition_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requisition_id uuid NOT NULL,
    item_id uuid NOT NULL,
    quantity_requested numeric NOT NULL,
    quantity_approved numeric,
    quantity_issued numeric DEFAULT 0 NOT NULL,
    CONSTRAINT stock_requisition_items_approved_range_check CHECK (((quantity_approved IS NULL) OR ((quantity_approved >= (0)::numeric) AND (quantity_approved <= quantity_requested)))),
    CONSTRAINT stock_requisition_items_issued_range_check CHECK (((quantity_issued >= (0)::numeric) AND (((quantity_approved IS NULL) AND (quantity_issued = (0)::numeric)) OR ((quantity_approved IS NOT NULL) AND (quantity_issued <= quantity_approved))))),
    CONSTRAINT stock_requisition_items_requested_positive_check CHECK ((quantity_requested > (0)::numeric))
);


--
-- Name: stock_requisitions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.stock_requisitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requesting_department_id uuid NOT NULL,
    from_inventory_location_id uuid,
    requested_by_staff_id uuid,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    priority text DEFAULT 'NORMAL'::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_by_staff_id uuid,
    approved_at timestamp with time zone,
    fulfilled_at timestamp with time zone,
    notes text,
    CONSTRAINT stock_requisitions_priority_check CHECK ((priority = ANY (ARRAY['LOW'::text, 'NORMAL'::text, 'HIGH'::text]))),
    CONSTRAINT stock_requisitions_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SUBMITTED'::text, 'APPROVED'::text, 'PARTIALLY_FULFILLED'::text, 'FULFILLED'::text, 'REJECTED'::text, 'CANCELLED'::text])))
);


--
-- Name: stock_transactions; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.stock_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    batch_id uuid,
    from_location_id uuid,
    to_location_id uuid,
    transaction_type text NOT NULL,
    quantity numeric NOT NULL,
    unit_cost numeric(14,4),
    reference_type text,
    reference_id uuid,
    reason text,
    performed_by_user_id uuid,
    performed_at timestamp with time zone DEFAULT now() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT stock_transactions_location_direction_check CHECK ((((transaction_type = ANY (ARRAY['RECEIVE'::text, 'ADJUSTMENT_IN'::text])) AND (from_location_id IS NULL) AND (to_location_id IS NOT NULL)) OR ((transaction_type = ANY (ARRAY['ADJUSTMENT_OUT'::text, 'DISPENSE'::text])) AND (from_location_id IS NOT NULL) AND (to_location_id IS NULL)) OR ((transaction_type = ANY (ARRAY['TRANSFER'::text, 'REQUISITION_ISSUE'::text])) AND (from_location_id IS NOT NULL) AND (to_location_id IS NOT NULL) AND (from_location_id <> to_location_id)))),
    CONSTRAINT stock_transactions_quantity_positive_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT stock_transactions_type_check CHECK ((transaction_type = ANY (ARRAY['RECEIVE'::text, 'ADJUSTMENT_IN'::text, 'ADJUSTMENT_OUT'::text, 'TRANSFER'::text, 'REQUISITION_ISSUE'::text, 'DISPENSE'::text])))
);


--
-- Name: suppliers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.suppliers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    code text,
    name text NOT NULL,
    contact_person text,
    phone text,
    email text,
    address text,
    tax_number text,
    status text DEFAULT 'active'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    CONSTRAINT suppliers_code_nonblank_check CHECK (((code IS NULL) OR (length(btrim(code)) > 0))),
    CONSTRAINT suppliers_name_nonblank_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT suppliers_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))
);


--
-- Name: surgery_postop_recoveries; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.surgery_postop_recoveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    surgery_request_id uuid,
    procedure_id uuid,
    theatre_session_id uuid,
    recovery_number text NOT NULL,
    recovery_location_id uuid,
    assessed_by_staff_id uuid,
    recovery_start_at timestamp with time zone DEFAULT now() NOT NULL,
    recovery_end_at timestamp with time zone,
    airway_status text,
    breathing_status text,
    circulation_status text,
    neurological_status text,
    consciousness_level text,
    pain_score numeric,
    nausea_vomiting boolean,
    oxygen_support text,
    oxygen_flow numeric,
    oxygen_unit text,
    vital_summary text,
    wound_or_site_status text,
    bleeding_status text,
    drains_status text,
    urine_output text,
    fluid_balance_summary text,
    complications text,
    medications_given text,
    postoperative_orders text,
    discharge_criteria text,
    discharge_status text DEFAULT 'in_recovery'::text NOT NULL,
    transferred_to_location_id uuid,
    transferred_at timestamp with time zone,
    transfer_notes text,
    status text DEFAULT 'active'::text NOT NULL,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT surgery_postop_recoveries_oxygen_check CHECK (((oxygen_flow IS NULL) OR (oxygen_flow >= (0)::numeric))),
    CONSTRAINT surgery_postop_recoveries_pain_check CHECK (((pain_score IS NULL) OR (pain_score >= (0)::numeric)))
);


--
-- Name: TABLE surgery_postop_recoveries; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.surgery_postop_recoveries IS '21E — Post-operative surgical recovery records';


--
-- Name: surgery_preop_assessments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.surgery_preop_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    surgery_request_id uuid,
    procedure_id uuid,
    assessed_by_staff_id uuid,
    assessment_number text NOT NULL,
    assessment_date timestamp with time zone DEFAULT now() NOT NULL,
    surgical_indication text,
    planned_procedure text,
    diagnosis text,
    medical_history text,
    surgical_history text,
    current_medications text,
    allergies_summary text,
    vital_summary text,
    airway_assessment text,
    cardiovascular_assessment text,
    respiratory_assessment text,
    neurological_assessment text,
    renal_assessment text,
    laboratory_summary text,
    imaging_summary text,
    anesthesia_risk_class text,
    surgical_risk_level text,
    fasting_status text,
    blood_available boolean DEFAULT false NOT NULL,
    blood_units_required integer,
    pregnancy_status text,
    consent_status text,
    consent_obtained_at timestamp with time zone,
    consent_obtained_by uuid,
    clearance_status text DEFAULT 'pending'::text NOT NULL,
    clearance_notes text,
    contraindications text,
    special_requirements text,
    status text DEFAULT 'draft'::text NOT NULL,
    completed_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT surgery_preop_assessments_blood_units_check CHECK (((blood_units_required IS NULL) OR (blood_units_required >= 0)))
);


--
-- Name: TABLE surgery_preop_assessments; Type: COMMENT; Schema: hms; Owner: -
--

COMMENT ON TABLE hms.surgery_preop_assessments IS '21B — Pre-operative surgical assessments';


--
-- Name: system_settings; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.system_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    facility_id uuid,
    setting_key text NOT NULL,
    setting_value jsonb NOT NULL,
    updated_by_user_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tasks; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    patient_id uuid,
    encounter_id uuid,
    department_id uuid,
    assigned_to_user_id uuid,
    assigned_to_role_id uuid,
    task_type text NOT NULL,
    title text NOT NULL,
    description text,
    priority text,
    status text DEFAULT 'open'::text NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: transfer_handovers; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.transfer_handovers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transfer_id uuid NOT NULL,
    handed_over_by_staff_id uuid,
    received_by_staff_id uuid,
    handover_at timestamp with time zone,
    situation text,
    background text,
    assessment text,
    recommendation text,
    pending_tasks text,
    medications_summary text,
    equipment_summary text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: triage_assessments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.triage_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid NOT NULL,
    encounter_id uuid NOT NULL,
    triage_level text,
    chief_complaint text,
    arrival_mode text,
    assessed_by_staff_id uuid,
    assessed_at timestamp with time zone DEFAULT now() NOT NULL,
    pain_score numeric,
    consciousness_level text,
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: user_roles; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    facility_id uuid,
    department_id uuid,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: ventilator_assignments; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ventilator_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ventilator_id uuid NOT NULL,
    icu_stay_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    assigned_by uuid,
    released_by uuid,
    reason text,
    notes text,
    CONSTRAINT ventilator_assignments_check CHECK (((released_at IS NULL) OR (released_at >= assigned_at)))
);


--
-- Name: ventilator_events; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ventilator_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ventilator_assignment_id uuid NOT NULL,
    event_datetime timestamp with time zone DEFAULT now() NOT NULL,
    event_type character varying(60) NOT NULL,
    severity character varying(30),
    description text,
    action_taken text,
    staff_id uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ventilator_settings; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ventilator_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ventilator_assignment_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    recorded_by uuid,
    mode character varying(100),
    fio2 numeric(6,2),
    peep numeric(8,2),
    pressure_support numeric(8,2),
    tidal_volume numeric(10,2),
    respiratory_rate numeric(8,2),
    inspiratory_pressure numeric(8,2),
    inspiratory_time numeric(8,2),
    flow_rate numeric(10,2),
    target_saturation numeric(6,2),
    actual_saturation numeric(6,2),
    other_settings jsonb,
    clinical_reason text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ventilators; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.ventilators (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    asset_id uuid,
    equipment_code character varying(100),
    manufacturer character varying(150),
    model character varying(150),
    serial_number character varying(150),
    ventilator_type character varying(100),
    status character varying(40) DEFAULT 'available'::character varying NOT NULL,
    current_icu_bed_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: wards; Type: TABLE; Schema: hms; Owner: -
--

CREATE TABLE hms.wards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    department_id uuid,
    location_id uuid,
    code text NOT NULL,
    name text NOT NULL,
    ward_type text,
    sex_restriction text,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: audit_logs id; Type: DEFAULT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs ALTER COLUMN id SET DEFAULT nextval('hms.audit_logs_id_seq'::regclass);


--
-- Name: integration_messages id; Type: DEFAULT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.integration_messages ALTER COLUMN id SET DEFAULT nextval('hms.integration_messages_id_seq'::regclass);


--
-- Name: login_events id; Type: DEFAULT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.login_events ALTER COLUMN id SET DEFAULT nextval('hms.login_events_id_seq'::regclass);


--
-- Name: admissions admissions_encounter_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.admissions
    ADD CONSTRAINT admissions_encounter_id_key UNIQUE (encounter_id);


--
-- Name: admissions admissions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.admissions
    ADD CONSTRAINT admissions_pkey PRIMARY KEY (id);


--
-- Name: allergies allergies_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.allergies
    ADD CONSTRAINT allergies_pkey PRIMARY KEY (id);


--
-- Name: ambulance_checks ambulance_checks_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_checks
    ADD CONSTRAINT ambulance_checks_pkey PRIMARY KEY (id);


--
-- Name: ambulance_crew_assignments ambulance_crew_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_crew_assignments
    ADD CONSTRAINT ambulance_crew_assignments_pkey PRIMARY KEY (id);


--
-- Name: ambulance_dispatches ambulance_dispatches_dispatch_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_dispatches
    ADD CONSTRAINT ambulance_dispatches_dispatch_number_key UNIQUE (dispatch_number);


--
-- Name: ambulance_dispatches ambulance_dispatches_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_dispatches
    ADD CONSTRAINT ambulance_dispatches_pkey PRIMARY KEY (id);


--
-- Name: ambulance_equipment ambulance_equipment_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_equipment
    ADD CONSTRAINT ambulance_equipment_pkey PRIMARY KEY (id);


--
-- Name: ambulance_events ambulance_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_events
    ADD CONSTRAINT ambulance_events_pkey PRIMARY KEY (id);


--
-- Name: ambulance_handovers ambulance_handovers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_pkey PRIMARY KEY (id);


--
-- Name: ambulance_requests ambulance_requests_facility_id_request_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_facility_id_request_number_key UNIQUE (facility_id, request_number);


--
-- Name: ambulance_requests ambulance_requests_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_pkey PRIMARY KEY (id);


--
-- Name: ambulance_transports ambulance_transports_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_transports
    ADD CONSTRAINT ambulance_transports_pkey PRIMARY KEY (id);


--
-- Name: ambulance_usage_logs ambulance_usage_logs_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_usage_logs
    ADD CONSTRAINT ambulance_usage_logs_pkey PRIMARY KEY (id);


--
-- Name: ambulances ambulances_facility_id_ambulance_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulances
    ADD CONSTRAINT ambulances_facility_id_ambulance_code_key UNIQUE (facility_id, ambulance_code);


--
-- Name: ambulances ambulances_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulances
    ADD CONSTRAINT ambulances_pkey PRIMARY KEY (id);


--
-- Name: anesthesia_assessments anesthesia_assessments_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_number_key UNIQUE (assessment_number);


--
-- Name: anesthesia_assessments anesthesia_assessments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_pkey PRIMARY KEY (id);


--
-- Name: anesthesia_records anesthesia_records_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_number_key UNIQUE (record_number);


--
-- Name: anesthesia_records anesthesia_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_pkey PRIMARY KEY (id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_number_key UNIQUE (recovery_number);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_pkey PRIMARY KEY (id);


--
-- Name: antenatal_records antenatal_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.antenatal_records
    ADD CONSTRAINT antenatal_number_key UNIQUE (antenatal_number);


--
-- Name: antenatal_records antenatal_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.antenatal_records
    ADD CONSTRAINT antenatal_records_pkey PRIMARY KEY (id);


--
-- Name: app_users app_users_auth_user_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.app_users
    ADD CONSTRAINT app_users_auth_user_id_key UNIQUE (auth_user_id);


--
-- Name: app_users app_users_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.app_users
    ADD CONSTRAINT app_users_pkey PRIMARY KEY (id);


--
-- Name: app_users app_users_username_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.app_users
    ADD CONSTRAINT app_users_username_key UNIQUE (username);


--
-- Name: appointments appointments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_pkey PRIMARY KEY (id);


--
-- Name: asset_maintenance asset_maintenance_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.asset_maintenance
    ADD CONSTRAINT asset_maintenance_pkey PRIMARY KEY (id);


--
-- Name: assets assets_organization_id_asset_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_organization_id_asset_number_key UNIQUE (organization_id, asset_number);


--
-- Name: assets assets_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_pkey PRIMARY KEY (id);


--
-- Name: attendance attendance_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.attendance
    ADD CONSTRAINT attendance_pkey PRIMARY KEY (id);


--
-- Name: attendance attendance_staff_id_attendance_date_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.attendance
    ADD CONSTRAINT attendance_staff_id_attendance_date_key UNIQUE (staff_id, attendance_date);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: authority_report_access authority_report_access_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_access
    ADD CONSTRAINT authority_report_access_pkey PRIMARY KEY (id);


--
-- Name: authority_report_submissions authority_report_submissions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_submissions
    ADD CONSTRAINT authority_report_submissions_pkey PRIMARY KEY (id);


--
-- Name: bed_assignments bed_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.bed_assignments
    ADD CONSTRAINT bed_assignments_pkey PRIMARY KEY (id);


--
-- Name: beds beds_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.beds
    ADD CONSTRAINT beds_pkey PRIMARY KEY (id);


--
-- Name: beds beds_ward_id_bed_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.beds
    ADD CONSTRAINT beds_ward_id_bed_number_key UNIQUE (ward_id, bed_number);


--
-- Name: billing_discounts billing_discounts_organization_id_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_organization_id_id_key UNIQUE (organization_id, id);


--
-- Name: billing_discounts billing_discounts_organization_id_idempotency_key_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_organization_id_idempotency_key_key UNIQUE (organization_id, idempotency_key);


--
-- Name: billing_discounts billing_discounts_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_pkey PRIMARY KEY (id);


--
-- Name: billing_number_sequences billing_number_sequences_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_number_sequences
    ADD CONSTRAINT billing_number_sequences_pkey PRIMARY KEY (organization_id, document_type);


--
-- Name: blood_crossmatches blood_crossmatches_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_crossmatches
    ADD CONSTRAINT blood_crossmatches_pkey PRIMARY KEY (id);


--
-- Name: blood_donations blood_donations_facility_id_donation_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donations
    ADD CONSTRAINT blood_donations_facility_id_donation_number_key UNIQUE (facility_id, donation_number);


--
-- Name: blood_donations blood_donations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donations
    ADD CONSTRAINT blood_donations_pkey PRIMARY KEY (id);


--
-- Name: blood_donors blood_donors_organization_id_donor_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donors
    ADD CONSTRAINT blood_donors_organization_id_donor_number_key UNIQUE (organization_id, donor_number);


--
-- Name: blood_donors blood_donors_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donors
    ADD CONSTRAINT blood_donors_pkey PRIMARY KEY (id);


--
-- Name: blood_issues blood_issues_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_pkey PRIMARY KEY (id);


--
-- Name: blood_requests blood_requests_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_requests
    ADD CONSTRAINT blood_requests_pkey PRIMARY KEY (id);


--
-- Name: blood_units blood_units_facility_id_unit_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_units
    ADD CONSTRAINT blood_units_facility_id_unit_number_key UNIQUE (facility_id, unit_number);


--
-- Name: blood_units blood_units_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_units
    ADD CONSTRAINT blood_units_pkey PRIMARY KEY (id);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_goal_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goal_revisions
    ADD CONSTRAINT care_plan_goal_revisions_goal_id_version_number_key UNIQUE (goal_id, version_number);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goal_revisions
    ADD CONSTRAINT care_plan_goal_revisions_pkey PRIMARY KEY (id);


--
-- Name: care_plan_goals care_plan_goals_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goals
    ADD CONSTRAINT care_plan_goals_pkey PRIMARY KEY (id);


--
-- Name: care_plan_interventions care_plan_interventions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_interventions
    ADD CONSTRAINT care_plan_interventions_pkey PRIMARY KEY (id);


--
-- Name: care_plan_revisions care_plan_revisions_care_plan_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_revisions
    ADD CONSTRAINT care_plan_revisions_care_plan_id_version_number_key UNIQUE (care_plan_id, version_number);


--
-- Name: care_plan_revisions care_plan_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_revisions
    ADD CONSTRAINT care_plan_revisions_pkey PRIMARY KEY (id);


--
-- Name: care_plans care_plans_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plans
    ADD CONSTRAINT care_plans_pkey PRIMARY KEY (id);


--
-- Name: charge_catalog charge_catalog_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.charge_catalog
    ADD CONSTRAINT charge_catalog_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: charge_catalog charge_catalog_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.charge_catalog
    ADD CONSTRAINT charge_catalog_pkey PRIMARY KEY (id);


--
-- Name: claims claims_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_pkey PRIMARY KEY (id);


--
-- Name: clinical_handovers clinical_handovers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_pkey PRIMARY KEY (id);


--
-- Name: clinical_notes clinical_notes_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_pkey PRIMARY KEY (id);


--
-- Name: conditions conditions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.conditions
    ADD CONSTRAINT conditions_pkey PRIMARY KEY (id);


--
-- Name: consents consents_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.consents
    ADD CONSTRAINT consents_pkey PRIMARY KEY (id);


--
-- Name: delivery_records delivery_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_number_key UNIQUE (delivery_number);


--
-- Name: delivery_records delivery_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_records_pkey PRIMARY KEY (id);


--
-- Name: departments departments_facility_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.departments
    ADD CONSTRAINT departments_facility_id_code_key UNIQUE (facility_id, code);


--
-- Name: departments departments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);


--
-- Name: discharges discharges_admission_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_admission_id_key UNIQUE (admission_id);


--
-- Name: discharges discharges_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_pkey PRIMARY KEY (id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: emergency_events emergency_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.emergency_events
    ADD CONSTRAINT emergency_events_pkey PRIMARY KEY (id);


--
-- Name: encounter_charges encounter_charges_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT encounter_charges_pkey PRIMARY KEY (id);


--
-- Name: encounter_locations encounter_locations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_locations
    ADD CONSTRAINT encounter_locations_pkey PRIMARY KEY (id);


--
-- Name: encounter_participants encounter_participants_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_participants
    ADD CONSTRAINT encounter_participants_pkey PRIMARY KEY (id);


--
-- Name: encounters encounters_facility_id_encounter_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_facility_id_encounter_number_key UNIQUE (facility_id, encounter_number);


--
-- Name: encounters encounters_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_pkey PRIMARY KEY (id);


--
-- Name: expense_events expense_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_events
    ADD CONSTRAINT expense_events_pkey PRIMARY KEY (id);


--
-- Name: expense_number_sequences expense_number_sequences_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_number_sequences
    ADD CONSTRAINT expense_number_sequences_pkey PRIMARY KEY (organization_id, document_year);


--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);


--
-- Name: external_identifiers external_identifiers_external_system_entity_type_external_i_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.external_identifiers
    ADD CONSTRAINT external_identifiers_external_system_entity_type_external_i_key UNIQUE (external_system, entity_type, external_identifier);


--
-- Name: external_identifiers external_identifiers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.external_identifiers
    ADD CONSTRAINT external_identifiers_pkey PRIMARY KEY (id);


--
-- Name: facilities facilities_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.facilities
    ADD CONSTRAINT facilities_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: facilities facilities_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.facilities
    ADD CONSTRAINT facilities_pkey PRIMARY KEY (id);


--
-- Name: form_definitions form_definitions_organization_id_code_version_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_definitions
    ADD CONSTRAINT form_definitions_organization_id_code_version_key UNIQUE (organization_id, code, version);


--
-- Name: form_definitions form_definitions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_definitions
    ADD CONSTRAINT form_definitions_pkey PRIMARY KEY (id);


--
-- Name: form_submissions form_submissions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_pkey PRIMARY KEY (id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_pkey PRIMARY KEY (id);


--
-- Name: gas_cylinders gas_cylinders_facility_id_cylinder_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinders
    ADD CONSTRAINT gas_cylinders_facility_id_cylinder_number_key UNIQUE (facility_id, cylinder_number);


--
-- Name: gas_cylinders gas_cylinders_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinders
    ADD CONSTRAINT gas_cylinders_pkey PRIMARY KEY (id);


--
-- Name: gas_types gas_types_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_types
    ADD CONSTRAINT gas_types_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: gas_types gas_types_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_types
    ADD CONSTRAINT gas_types_pkey PRIMARY KEY (id);


--
-- Name: goods_receipt_items goods_receipt_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_pkey PRIMARY KEY (id);


--
-- Name: goods_receipts goods_receipts_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_pkey PRIMARY KEY (id);


--
-- Name: icu_assessments icu_assessments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_assessments
    ADD CONSTRAINT icu_assessments_pkey PRIMARY KEY (id);


--
-- Name: icu_bed_assignments icu_bed_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_bed_assignments
    ADD CONSTRAINT icu_bed_assignments_pkey PRIMARY KEY (id);


--
-- Name: icu_beds icu_beds_icu_unit_id_bed_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_beds
    ADD CONSTRAINT icu_beds_icu_unit_id_bed_number_key UNIQUE (icu_unit_id, bed_number);


--
-- Name: icu_beds icu_beds_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_beds
    ADD CONSTRAINT icu_beds_pkey PRIMARY KEY (id);


--
-- Name: icu_clinical_events icu_clinical_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_clinical_events
    ADD CONSTRAINT icu_clinical_events_pkey PRIMARY KEY (id);


--
-- Name: icu_discharge_summaries icu_discharge_summaries_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_discharge_summaries
    ADD CONSTRAINT icu_discharge_summaries_pkey PRIMARY KEY (id);


--
-- Name: icu_fluid_records icu_fluid_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_fluid_records
    ADD CONSTRAINT icu_fluid_records_pkey PRIMARY KEY (id);


--
-- Name: icu_handovers icu_handovers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_handovers
    ADD CONSTRAINT icu_handovers_pkey PRIMARY KEY (id);


--
-- Name: icu_monitoring_records icu_monitoring_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_monitoring_records
    ADD CONSTRAINT icu_monitoring_records_pkey PRIMARY KEY (id);


--
-- Name: icu_rounds icu_rounds_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_rounds
    ADD CONSTRAINT icu_rounds_pkey PRIMARY KEY (id);


--
-- Name: icu_stays icu_stays_facility_id_stay_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_facility_id_stay_number_key UNIQUE (facility_id, stay_number);


--
-- Name: icu_stays icu_stays_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_pkey PRIMARY KEY (id);


--
-- Name: icu_units icu_units_facility_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_units
    ADD CONSTRAINT icu_units_facility_id_code_key UNIQUE (facility_id, code);


--
-- Name: icu_units icu_units_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_units
    ADD CONSTRAINT icu_units_pkey PRIMARY KEY (id);


--
-- Name: imaging_critical_events imaging_critical_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_critical_events
    ADD CONSTRAINT imaging_critical_events_pkey PRIMARY KEY (id);


--
-- Name: imaging_orders imaging_orders_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_pkey PRIMARY KEY (id);


--
-- Name: imaging_orders imaging_orders_service_request_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_service_request_id_key UNIQUE (service_request_id);


--
-- Name: imaging_report_versions imaging_report_versions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_pkey PRIMARY KEY (id);


--
-- Name: imaging_report_versions imaging_report_versions_report_version_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_report_version_key UNIQUE (imaging_report_id, version_number);


--
-- Name: imaging_reports imaging_reports_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_pkey PRIMARY KEY (id);


--
-- Name: imaging_studies imaging_studies_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_studies
    ADD CONSTRAINT imaging_studies_pkey PRIMARY KEY (id);


--
-- Name: incidents incidents_facility_id_incident_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_facility_id_incident_number_key UNIQUE (facility_id, incident_number);


--
-- Name: incidents incidents_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_pkey PRIMARY KEY (id);


--
-- Name: insurance_claim_items insurance_claim_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_claim_items
    ADD CONSTRAINT insurance_claim_items_pkey PRIMARY KEY (id);


--
-- Name: insurance_eligibility_checks insurance_eligibility_checks_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_eligibility_checks
    ADD CONSTRAINT insurance_eligibility_checks_pkey PRIMARY KEY (id);


--
-- Name: insurance_number_sequences insurance_number_sequences_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_number_sequences
    ADD CONSTRAINT insurance_number_sequences_pkey PRIMARY KEY (organization_id, document_type);


--
-- Name: integration_endpoints integration_endpoints_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.integration_endpoints
    ADD CONSTRAINT integration_endpoints_pkey PRIMARY KEY (id);


--
-- Name: integration_messages integration_messages_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.integration_messages
    ADD CONSTRAINT integration_messages_pkey PRIMARY KEY (id);


--
-- Name: inventory_batches inventory_batches_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_batches
    ADD CONSTRAINT inventory_batches_pkey PRIMARY KEY (id);


--
-- Name: inventory_items inventory_items_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_items
    ADD CONSTRAINT inventory_items_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: inventory_items inventory_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_items
    ADD CONSTRAINT inventory_items_pkey PRIMARY KEY (id);


--
-- Name: inventory_locations inventory_locations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_locations
    ADD CONSTRAINT inventory_locations_pkey PRIMARY KEY (id);


--
-- Name: invoice_items invoice_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT invoice_items_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_organization_id_invoice_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_organization_id_invoice_number_key UNIQUE (organization_id, invoice_number);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: lab_order_items lab_order_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_order_items
    ADD CONSTRAINT lab_order_items_pkey PRIMARY KEY (id);


--
-- Name: lab_orders lab_orders_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_pkey PRIMARY KEY (id);


--
-- Name: lab_orders lab_orders_service_request_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_service_request_id_key UNIQUE (service_request_id);


--
-- Name: lab_result_items lab_result_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_items
    ADD CONSTRAINT lab_result_items_pkey PRIMARY KEY (id);


--
-- Name: lab_result_versions lab_result_versions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_versions
    ADD CONSTRAINT lab_result_versions_pkey PRIMARY KEY (id);


--
-- Name: lab_result_versions lab_result_versions_result_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_versions
    ADD CONSTRAINT lab_result_versions_result_number_key UNIQUE (lab_result_id, version_number);


--
-- Name: lab_results lab_results_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_pkey PRIMARY KEY (id);


--
-- Name: lab_test_catalog lab_test_catalog_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_test_catalog
    ADD CONSTRAINT lab_test_catalog_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: lab_test_catalog lab_test_catalog_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_test_catalog
    ADD CONSTRAINT lab_test_catalog_pkey PRIMARY KEY (id);


--
-- Name: labor_records labor_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_number_key UNIQUE (labor_number);


--
-- Name: labor_records labor_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_records_pkey PRIMARY KEY (id);


--
-- Name: leave_requests leave_requests_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.leave_requests
    ADD CONSTRAINT leave_requests_pkey PRIMARY KEY (id);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: login_events login_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.login_events
    ADD CONSTRAINT login_events_pkey PRIMARY KEY (id);


--
-- Name: medication_administration_revisions medication_administration_rev_medication_administration_id__key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administration_revisions
    ADD CONSTRAINT medication_administration_rev_medication_administration_id__key UNIQUE (medication_administration_id, version_number);


--
-- Name: medication_administration_revisions medication_administration_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administration_revisions
    ADD CONSTRAINT medication_administration_revisions_pkey PRIMARY KEY (id);


--
-- Name: medication_administrations medication_administrations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_pkey PRIMARY KEY (id);


--
-- Name: medication_dispenses medication_dispenses_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_pkey PRIMARY KEY (id);


--
-- Name: medication_requests medication_requests_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_pkey PRIMARY KEY (id);


--
-- Name: medications medications_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medications
    ADD CONSTRAINT medications_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: medications medications_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medications
    ADD CONSTRAINT medications_pkey PRIMARY KEY (id);


--
-- Name: newborn_records newborn_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_number_key UNIQUE (newborn_number);


--
-- Name: newborn_records newborn_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_records_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: number_sequences number_sequences_organization_id_facility_id_sequence_key_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.number_sequences
    ADD CONSTRAINT number_sequences_organization_id_facility_id_sequence_key_key UNIQUE (organization_id, facility_id, sequence_key);


--
-- Name: number_sequences number_sequences_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.number_sequences
    ADD CONSTRAINT number_sequences_pkey PRIMARY KEY (id);


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_assessment_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessment_revisions
    ADD CONSTRAINT nursing_assessment_revisions_assessment_id_version_number_key UNIQUE (assessment_id, version_number);


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessment_revisions
    ADD CONSTRAINT nursing_assessment_revisions_pkey PRIMARY KEY (id);


--
-- Name: nursing_assessments nursing_assessments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_pkey PRIMARY KEY (id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_pkey PRIMARY KEY (id);


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_entry_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entry_revisions
    ADD CONSTRAINT nursing_fluid_entry_revisions_entry_id_version_number_key UNIQUE (entry_id, version_number);


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entry_revisions
    ADD CONSTRAINT nursing_fluid_entry_revisions_pkey PRIMARY KEY (id);


--
-- Name: nursing_observation_revisions nursing_observation_revisions_observation_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_observation_revisions
    ADD CONSTRAINT nursing_observation_revisions_observation_id_version_number_key UNIQUE (observation_id, version_number);


--
-- Name: nursing_observation_revisions nursing_observation_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_observation_revisions
    ADD CONSTRAINT nursing_observation_revisions_pkey PRIMARY KEY (id);


--
-- Name: nursing_task_events nursing_task_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_pkey PRIMARY KEY (id);


--
-- Name: nursing_tasks nursing_tasks_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_pkey PRIMARY KEY (id);


--
-- Name: nursing_wound_records nursing_wound_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_pkey PRIMARY KEY (id);


--
-- Name: nursing_wound_revisions nursing_wound_revisions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_revisions
    ADD CONSTRAINT nursing_wound_revisions_pkey PRIMARY KEY (id);


--
-- Name: nursing_wound_revisions nursing_wound_revisions_wound_record_id_version_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_revisions
    ADD CONSTRAINT nursing_wound_revisions_wound_record_id_version_number_key UNIQUE (wound_record_id, version_number);


--
-- Name: observations observations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.observations
    ADD CONSTRAINT observations_pkey PRIMARY KEY (id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_pkey PRIMARY KEY (id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_session_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_session_number_key UNIQUE (session_number);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: patient_accounts patient_accounts_organization_id_account_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_accounts
    ADD CONSTRAINT patient_accounts_organization_id_account_number_key UNIQUE (organization_id, account_number);


--
-- Name: patient_accounts patient_accounts_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_accounts
    ADD CONSTRAINT patient_accounts_pkey PRIMARY KEY (id);


--
-- Name: patient_addresses patient_addresses_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_addresses
    ADD CONSTRAINT patient_addresses_pkey PRIMARY KEY (id);


--
-- Name: patient_contacts patient_contacts_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_contacts
    ADD CONSTRAINT patient_contacts_pkey PRIMARY KEY (id);


--
-- Name: patient_coverages patient_coverages_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_pkey PRIMARY KEY (id);


--
-- Name: patient_flags patient_flags_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_flags
    ADD CONSTRAINT patient_flags_pkey PRIMARY KEY (id);


--
-- Name: patient_identifiers patient_identifiers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_identifiers
    ADD CONSTRAINT patient_identifiers_pkey PRIMARY KEY (id);


--
-- Name: patient_preferences patient_preferences_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_preferences
    ADD CONSTRAINT patient_preferences_pkey PRIMARY KEY (patient_id);


--
-- Name: patient_related_people patient_related_people_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_related_people
    ADD CONSTRAINT patient_related_people_pkey PRIMARY KEY (id);


--
-- Name: patient_report_actions patient_report_actions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_report_actions
    ADD CONSTRAINT patient_report_actions_pkey PRIMARY KEY (id);


--
-- Name: patient_reports patient_reports_organization_id_report_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_organization_id_report_number_key UNIQUE (organization_id, report_number);


--
-- Name: patient_reports patient_reports_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_pkey PRIMARY KEY (id);


--
-- Name: patient_transfers patient_transfers_facility_id_transfer_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_facility_id_transfer_number_key UNIQUE (facility_id, transfer_number);


--
-- Name: patient_transfers patient_transfers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_pkey PRIMARY KEY (id);


--
-- Name: patient_user_links patient_user_links_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_user_links
    ADD CONSTRAINT patient_user_links_pkey PRIMARY KEY (id);


--
-- Name: patients patients_organization_id_medical_record_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patients
    ADD CONSTRAINT patients_organization_id_medical_record_number_key UNIQUE (organization_id, medical_record_number);


--
-- Name: patients patients_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patients
    ADD CONSTRAINT patients_pkey PRIMARY KEY (id);


--
-- Name: payers payers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payers
    ADD CONSTRAINT payers_pkey PRIMARY KEY (id);


--
-- Name: payment_allocations payment_allocations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT payment_allocations_pkey PRIMARY KEY (id);


--
-- Name: payments payments_organization_id_payment_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_organization_id_payment_number_key UNIQUE (organization_id, payment_number);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: permissions permissions_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.permissions
    ADD CONSTRAINT permissions_code_key UNIQUE (code);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: postpartum_records postpartum_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_number_key UNIQUE (postpartum_number);


--
-- Name: postpartum_records postpartum_records_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_records_pkey PRIMARY KEY (id);


--
-- Name: price_list_items price_list_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT price_list_items_pkey PRIMARY KEY (id);


--
-- Name: price_list_items price_list_items_price_list_id_charge_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT price_list_items_price_list_id_charge_id_key UNIQUE (price_list_id, charge_id);


--
-- Name: price_lists price_lists_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_lists
    ADD CONSTRAINT price_lists_pkey PRIMARY KEY (id);


--
-- Name: procedures procedures_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_pkey PRIMARY KEY (id);


--
-- Name: procurement_document_counters procurement_document_counters_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procurement_document_counters
    ADD CONSTRAINT procurement_document_counters_pkey PRIMARY KEY (organization_id, document_type, period);


--
-- Name: provider_schedules provider_schedules_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.provider_schedules
    ADD CONSTRAINT provider_schedules_pkey PRIMARY KEY (id);


--
-- Name: public_report_actions public_report_actions_action_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_action_number_key UNIQUE (action_number);


--
-- Name: public_report_actions public_report_actions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_pkey PRIMARY KEY (id);


--
-- Name: public_report_assignments public_report_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_assignments
    ADD CONSTRAINT public_report_assignments_pkey PRIMARY KEY (id);


--
-- Name: public_report_attachments public_report_attachments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_attachments
    ADD CONSTRAINT public_report_attachments_pkey PRIMARY KEY (id);


--
-- Name: public_report_categories public_report_categories_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_categories
    ADD CONSTRAINT public_report_categories_code_key UNIQUE (code);


--
-- Name: public_report_categories public_report_categories_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_categories
    ADD CONSTRAINT public_report_categories_pkey PRIMARY KEY (id);


--
-- Name: public_report_communications public_report_communications_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_communications
    ADD CONSTRAINT public_report_communications_pkey PRIMARY KEY (id);


--
-- Name: public_report_followups public_report_followups_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_followups
    ADD CONSTRAINT public_report_followups_pkey PRIMARY KEY (id);


--
-- Name: public_report_investigations public_report_investigations_investigation_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_investigations
    ADD CONSTRAINT public_report_investigations_investigation_number_key UNIQUE (investigation_number);


--
-- Name: public_report_investigations public_report_investigations_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_investigations
    ADD CONSTRAINT public_report_investigations_pkey PRIMARY KEY (id);


--
-- Name: public_report_parties public_report_parties_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_parties
    ADD CONSTRAINT public_report_parties_pkey PRIMARY KEY (id);


--
-- Name: public_report_relationships public_report_relationships_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_relationships
    ADD CONSTRAINT public_report_relationships_pkey PRIMARY KEY (id);


--
-- Name: public_report_relationships public_report_relationships_report_id_related_report_id_rel_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_relationships
    ADD CONSTRAINT public_report_relationships_report_id_related_report_id_rel_key UNIQUE (report_id, related_report_id, relationship_type);


--
-- Name: public_report_reviews public_report_reviews_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_reviews
    ADD CONSTRAINT public_report_reviews_pkey PRIMARY KEY (id);


--
-- Name: public_report_sources public_report_sources_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_sources
    ADD CONSTRAINT public_report_sources_code_key UNIQUE (code);


--
-- Name: public_report_sources public_report_sources_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_sources
    ADD CONSTRAINT public_report_sources_pkey PRIMARY KEY (id);


--
-- Name: public_report_status_history public_report_status_history_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_status_history
    ADD CONSTRAINT public_report_status_history_pkey PRIMARY KEY (id);


--
-- Name: public_report_tag_links public_report_tag_links_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tag_links
    ADD CONSTRAINT public_report_tag_links_pkey PRIMARY KEY (id);


--
-- Name: public_report_tag_links public_report_tag_links_report_id_tag_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tag_links
    ADD CONSTRAINT public_report_tag_links_report_id_tag_id_key UNIQUE (report_id, tag_id);


--
-- Name: public_report_tags public_report_tags_name_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tags
    ADD CONSTRAINT public_report_tags_name_key UNIQUE (name);


--
-- Name: public_report_tags public_report_tags_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tags
    ADD CONSTRAINT public_report_tags_pkey PRIMARY KEY (id);


--
-- Name: public_reports public_reports_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_pkey PRIMARY KEY (id);


--
-- Name: public_reports public_reports_report_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_report_number_key UNIQUE (report_number);


--
-- Name: purchase_order_items purchase_order_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_order_items
    ADD CONSTRAINT purchase_order_items_pkey PRIMARY KEY (id);


--
-- Name: purchase_orders purchase_orders_organization_id_po_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_organization_id_po_number_key UNIQUE (organization_id, po_number);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: queue_entries queue_entries_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queue_entries
    ADD CONSTRAINT queue_entries_pkey PRIMARY KEY (id);


--
-- Name: queues queues_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queues
    ADD CONSTRAINT queues_pkey PRIMARY KEY (id);


--
-- Name: recurring_issue_actions recurring_issue_actions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_actions
    ADD CONSTRAINT recurring_issue_actions_pkey PRIMARY KEY (id);


--
-- Name: recurring_issue_cases recurring_issue_cases_issue_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_issue_number_key UNIQUE (issue_number);


--
-- Name: recurring_issue_cases recurring_issue_cases_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_pkey PRIMARY KEY (id);


--
-- Name: recurring_issue_reports recurring_issue_reports_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_reports
    ADD CONSTRAINT recurring_issue_reports_pkey PRIMARY KEY (id);


--
-- Name: recurring_issue_reports recurring_issue_reports_recurring_issue_id_report_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_reports
    ADD CONSTRAINT recurring_issue_reports_recurring_issue_id_report_id_key UNIQUE (recurring_issue_id, report_id);


--
-- Name: reference_codes reference_codes_code_system_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reference_codes
    ADD CONSTRAINT reference_codes_code_system_code_key UNIQUE (code_system, code);


--
-- Name: reference_codes reference_codes_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reference_codes
    ADD CONSTRAINT reference_codes_pkey PRIMARY KEY (id);


--
-- Name: referrals referrals_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_pkey PRIMARY KEY (id);


--
-- Name: report_definitions report_definitions_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_definitions
    ADD CONSTRAINT report_definitions_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: report_definitions report_definitions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_definitions
    ADD CONSTRAINT report_definitions_pkey PRIMARY KEY (id);


--
-- Name: report_runs report_runs_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_runs
    ADD CONSTRAINT report_runs_pkey PRIMARY KEY (id);


--
-- Name: reporting_authorities reporting_authorities_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reporting_authorities
    ADD CONSTRAINT reporting_authorities_code_key UNIQUE (code);


--
-- Name: reporting_authorities reporting_authorities_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reporting_authorities
    ADD CONSTRAINT reporting_authorities_pkey PRIMARY KEY (id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_id, permission_id);


--
-- Name: roles roles_organization_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.roles
    ADD CONSTRAINT roles_organization_id_code_key UNIQUE (organization_id, code);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: rooms rooms_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);


--
-- Name: rooms rooms_ward_id_room_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.rooms
    ADD CONSTRAINT rooms_ward_id_room_number_key UNIQUE (ward_id, room_number);


--
-- Name: service_requests service_requests_facility_id_request_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_facility_id_request_number_key UNIQUE (facility_id, request_number);


--
-- Name: service_requests service_requests_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_pkey PRIMARY KEY (id);


--
-- Name: specimens specimens_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_pkey PRIMARY KEY (id);


--
-- Name: staff_department_assignments staff_department_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_department_assignments
    ADD CONSTRAINT staff_department_assignments_pkey PRIMARY KEY (id);


--
-- Name: staff staff_organization_id_employee_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff
    ADD CONSTRAINT staff_organization_id_employee_number_key UNIQUE (organization_id, employee_number);


--
-- Name: staff staff_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff
    ADD CONSTRAINT staff_pkey PRIMARY KEY (id);


--
-- Name: staff_shifts staff_shifts_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_shifts
    ADD CONSTRAINT staff_shifts_pkey PRIMARY KEY (id);


--
-- Name: staff staff_user_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff
    ADD CONSTRAINT staff_user_id_key UNIQUE (user_id);


--
-- Name: stock_balances stock_balances_item_id_inventory_location_id_batch_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_balances
    ADD CONSTRAINT stock_balances_item_id_inventory_location_id_batch_id_key UNIQUE NULLS NOT DISTINCT (item_id, inventory_location_id, batch_id);


--
-- Name: stock_balances stock_balances_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_balances
    ADD CONSTRAINT stock_balances_pkey PRIMARY KEY (id);


--
-- Name: stock_requisition_items stock_requisition_items_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisition_items
    ADD CONSTRAINT stock_requisition_items_pkey PRIMARY KEY (id);


--
-- Name: stock_requisitions stock_requisitions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisitions
    ADD CONSTRAINT stock_requisitions_pkey PRIMARY KEY (id);


--
-- Name: stock_transactions stock_transactions_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_pkey PRIMARY KEY (id);


--
-- Name: suppliers suppliers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);


--
-- Name: surgery_postop_recoveries surgery_postop_recoveries_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_recoveries_number_key UNIQUE (recovery_number);


--
-- Name: surgery_postop_recoveries surgery_postop_recoveries_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_recoveries_pkey PRIMARY KEY (id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_assessment_number_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_assessment_number_key UNIQUE (assessment_number);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_pkey PRIMARY KEY (id);


--
-- Name: system_settings system_settings_organization_id_facility_id_setting_key_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.system_settings
    ADD CONSTRAINT system_settings_organization_id_facility_id_setting_key_key UNIQUE (organization_id, facility_id, setting_key);


--
-- Name: system_settings system_settings_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.system_settings
    ADD CONSTRAINT system_settings_pkey PRIMARY KEY (id);


--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);


--
-- Name: transfer_handovers transfer_handovers_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.transfer_handovers
    ADD CONSTRAINT transfer_handovers_pkey PRIMARY KEY (id);


--
-- Name: triage_assessments triage_assessments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.triage_assessments
    ADD CONSTRAINT triage_assessments_pkey PRIMARY KEY (id);


--
-- Name: patient_user_links uq_patient_user_links_user_patient; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_user_links
    ADD CONSTRAINT uq_patient_user_links_user_patient UNIQUE (user_id, patient_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_user_id_role_id_facility_id_department_id_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_user_id_role_id_facility_id_department_id_key UNIQUE (user_id, role_id, facility_id, department_id);


--
-- Name: ventilator_assignments ventilator_assignments_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_pkey PRIMARY KEY (id);


--
-- Name: ventilator_events ventilator_events_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_events
    ADD CONSTRAINT ventilator_events_pkey PRIMARY KEY (id);


--
-- Name: ventilator_settings ventilator_settings_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_settings
    ADD CONSTRAINT ventilator_settings_pkey PRIMARY KEY (id);


--
-- Name: ventilators ventilators_facility_id_equipment_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilators
    ADD CONSTRAINT ventilators_facility_id_equipment_code_key UNIQUE (facility_id, equipment_code);


--
-- Name: ventilators ventilators_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilators
    ADD CONSTRAINT ventilators_pkey PRIMARY KEY (id);


--
-- Name: wards wards_facility_id_code_key; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.wards
    ADD CONSTRAINT wards_facility_id_code_key UNIQUE (facility_id, code);


--
-- Name: wards wards_pkey; Type: CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.wards
    ADD CONSTRAINT wards_pkey PRIMARY KEY (id);


--
-- Name: care_plan_goal_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX care_plan_goal_revisions_record_version_idx ON hms.care_plan_goal_revisions USING btree (goal_id, version_number DESC);


--
-- Name: care_plan_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX care_plan_revisions_record_version_idx ON hms.care_plan_revisions USING btree (care_plan_id, version_number DESC);


--
-- Name: charge_catalog_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX charge_catalog_organization_id_id_billing_key ON hms.charge_catalog USING btree (organization_id, id);


--
-- Name: claims_org_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX claims_org_id_insurance_key ON hms.claims USING btree (organization_id, id);


--
-- Name: claims_org_id_invoice_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX claims_org_id_invoice_insurance_key ON hms.claims USING btree (organization_id, id, invoice_id);


--
-- Name: departments_facility_id_id_expenses_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX departments_facility_id_id_expenses_key ON hms.departments USING btree (facility_id, id);


--
-- Name: departments_facility_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX departments_facility_id_id_procurement_key ON hms.departments USING btree (facility_id, id);


--
-- Name: encounter_charges_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX encounter_charges_organization_id_id_billing_key ON hms.encounter_charges USING btree (organization_id, id);


--
-- Name: expenses_organization_expense_number_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX expenses_organization_expense_number_key ON hms.expenses USING btree (organization_id, expense_number);


--
-- Name: expenses_organization_id_id_expenses_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX expenses_organization_id_id_expenses_key ON hms.expenses USING btree (organization_id, id);


--
-- Name: facilities_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX facilities_organization_id_id_billing_key ON hms.facilities USING btree (organization_id, id);


--
-- Name: facilities_organization_id_id_expenses_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX facilities_organization_id_id_expenses_key ON hms.facilities USING btree (organization_id, id);


--
-- Name: facilities_organization_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX facilities_organization_id_id_procurement_key ON hms.facilities USING btree (organization_id, id);


--
-- Name: goods_receipt_items_receipt_po_item_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX goods_receipt_items_receipt_po_item_key ON hms.goods_receipt_items USING btree (goods_receipt_id, purchase_order_item_id);


--
-- Name: goods_receipts_org_number_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX goods_receipts_org_number_key ON hms.goods_receipts USING btree (organization_id, receipt_number);


--
-- Name: goods_receipts_organization_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX goods_receipts_organization_id_id_procurement_key ON hms.goods_receipts USING btree (organization_id, id);


--
-- Name: idx_ambulance_dispatches_ambulance; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_dispatches_ambulance ON hms.ambulance_dispatches USING btree (ambulance_id);


--
-- Name: idx_ambulance_events_ambulance; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_events_ambulance ON hms.ambulance_events USING btree (ambulance_id, event_datetime);


--
-- Name: idx_ambulance_requests_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_requests_patient ON hms.ambulance_requests USING btree (patient_id);


--
-- Name: idx_ambulance_requests_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_requests_status ON hms.ambulance_requests USING btree (status);


--
-- Name: idx_ambulance_requests_time; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_requests_time ON hms.ambulance_requests USING btree (requested_at);


--
-- Name: idx_ambulance_transports_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulance_transports_patient ON hms.ambulance_transports USING btree (patient_id);


--
-- Name: idx_ambulances_facility_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ambulances_facility_status ON hms.ambulances USING btree (facility_id, status);


--
-- Name: idx_anesthesia_assess_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_date ON hms.anesthesia_assessments USING btree (assessment_at);


--
-- Name: idx_anesthesia_assess_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_encounter ON hms.anesthesia_assessments USING btree (encounter_id);


--
-- Name: idx_anesthesia_assess_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_patient ON hms.anesthesia_assessments USING btree (patient_id);


--
-- Name: idx_anesthesia_assess_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_procedure ON hms.anesthesia_assessments USING btree (procedure_id);


--
-- Name: idx_anesthesia_assess_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_status ON hms.anesthesia_assessments USING btree (status);


--
-- Name: idx_anesthesia_assess_theatre; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_assess_theatre ON hms.anesthesia_assessments USING btree (theatre_session_id);


--
-- Name: idx_anesthesia_records_assessment; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_assessment ON hms.anesthesia_records USING btree (anesthesia_assessment_id);


--
-- Name: idx_anesthesia_records_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_encounter ON hms.anesthesia_records USING btree (encounter_id);


--
-- Name: idx_anesthesia_records_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_patient ON hms.anesthesia_records USING btree (patient_id);


--
-- Name: idx_anesthesia_records_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_procedure ON hms.anesthesia_records USING btree (procedure_id);


--
-- Name: idx_anesthesia_records_start; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_start ON hms.anesthesia_records USING btree (start_at);


--
-- Name: idx_anesthesia_records_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_status ON hms.anesthesia_records USING btree (status);


--
-- Name: idx_anesthesia_records_theatre; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_records_theatre ON hms.anesthesia_records USING btree (theatre_session_id);


--
-- Name: idx_anesthesia_recovery_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_recovery_encounter ON hms.anesthesia_recoveries USING btree (encounter_id);


--
-- Name: idx_anesthesia_recovery_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_recovery_patient ON hms.anesthesia_recoveries USING btree (patient_id);


--
-- Name: idx_anesthesia_recovery_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_recovery_procedure ON hms.anesthesia_recoveries USING btree (procedure_id);


--
-- Name: idx_anesthesia_recovery_record; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_recovery_record ON hms.anesthesia_recoveries USING btree (anesthesia_record_id);


--
-- Name: idx_anesthesia_recovery_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_anesthesia_recovery_status ON hms.anesthesia_recoveries USING btree (status);


--
-- Name: idx_antenatal_edd; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_antenatal_edd ON hms.antenatal_records USING btree (edd_date);


--
-- Name: idx_antenatal_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_antenatal_encounter ON hms.antenatal_records USING btree (encounter_id);


--
-- Name: idx_antenatal_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_antenatal_patient ON hms.antenatal_records USING btree (patient_id);


--
-- Name: idx_antenatal_staff; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_antenatal_staff ON hms.antenatal_records USING btree (attending_staff_id);


--
-- Name: idx_antenatal_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_antenatal_status ON hms.antenatal_records USING btree (status);


--
-- Name: idx_appointments_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_appointments_patient_date ON hms.appointments USING btree (patient_id, scheduled_start DESC);


--
-- Name: idx_audit_entity; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_audit_entity ON hms.audit_logs USING btree (entity_type, entity_id, occurred_at DESC);


--
-- Name: idx_audit_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_audit_patient ON hms.audit_logs USING btree (patient_id, occurred_at DESC);


--
-- Name: idx_authority_submissions_authority; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_authority_submissions_authority ON hms.authority_report_submissions USING btree (authority_id);


--
-- Name: idx_authority_submissions_report; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_authority_submissions_report ON hms.authority_report_submissions USING btree (report_id);


--
-- Name: idx_bed_assignments_current; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_bed_assignments_current ON hms.bed_assignments USING btree (bed_id, status, ends_at);


--
-- Name: idx_billing_charges_org_admission; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_charges_org_admission ON hms.encounter_charges USING btree (organization_id, admission_id, created_at DESC);


--
-- Name: idx_billing_charges_org_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_charges_org_patient_date ON hms.encounter_charges USING btree (organization_id, patient_id, created_at DESC);


--
-- Name: idx_billing_charges_org_status_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_charges_org_status_date ON hms.encounter_charges USING btree (organization_id, status, created_at DESC);


--
-- Name: idx_billing_discounts_org_invoice; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_discounts_org_invoice ON hms.billing_discounts USING btree (organization_id, invoice_id, created_at DESC);


--
-- Name: idx_billing_invoices_org_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_invoices_org_patient_date ON hms.invoices USING btree (organization_id, patient_id, invoice_date DESC);


--
-- Name: idx_billing_invoices_org_status_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_invoices_org_status_date ON hms.invoices USING btree (organization_id, status, invoice_date DESC);


--
-- Name: idx_billing_payments_org_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_payments_org_patient_date ON hms.payments USING btree (organization_id, patient_id, paid_at DESC);


--
-- Name: idx_billing_prices_org_service_dates; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_prices_org_service_dates ON hms.price_list_items USING btree (organization_id, charge_id, price_list_id);


--
-- Name: idx_billing_refunds_org_invoice; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_refunds_org_invoice ON hms.refunds USING btree (organization_id, invoice_id, requested_at DESC);


--
-- Name: idx_billing_refunds_org_payment; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_billing_refunds_org_payment ON hms.refunds USING btree (organization_id, payment_id, requested_at DESC);


--
-- Name: idx_claims_org_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_claims_org_patient_date ON hms.claims USING btree (organization_id, patient_id, claim_date DESC);


--
-- Name: idx_claims_org_status_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_claims_org_status_date ON hms.claims USING btree (organization_id, status, claim_date DESC);


--
-- Name: idx_conditions_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_conditions_patient ON hms.conditions USING btree (patient_id, clinical_status);


--
-- Name: idx_delivery_antenatal; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_antenatal ON hms.delivery_records USING btree (antenatal_id);


--
-- Name: idx_delivery_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_date ON hms.delivery_records USING btree (delivery_at);


--
-- Name: idx_delivery_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_encounter ON hms.delivery_records USING btree (encounter_id);


--
-- Name: idx_delivery_labor; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_labor ON hms.delivery_records USING btree (labor_id);


--
-- Name: idx_delivery_mode; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_mode ON hms.delivery_records USING btree (delivery_mode);


--
-- Name: idx_delivery_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_delivery_patient ON hms.delivery_records USING btree (patient_id);


--
-- Name: idx_encounters_patient_started; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_encounters_patient_started ON hms.encounters USING btree (patient_id, started_at DESC);


--
-- Name: idx_expense_events_org_expense_time; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expense_events_org_expense_time ON hms.expense_events USING btree (organization_id, expense_id, occurred_at DESC, id DESC);


--
-- Name: idx_expenses_org_category_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expenses_org_category_date ON hms.expenses USING btree (organization_id, category, expense_date DESC, id DESC);


--
-- Name: idx_expenses_org_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expenses_org_date ON hms.expenses USING btree (organization_id, expense_date DESC, id DESC);


--
-- Name: idx_expenses_org_department_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expenses_org_department_date ON hms.expenses USING btree (organization_id, department_id, expense_date DESC, id DESC) WHERE (department_id IS NOT NULL);


--
-- Name: idx_expenses_org_status_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expenses_org_status_date ON hms.expenses USING btree (organization_id, status, expense_date DESC, id DESC);


--
-- Name: idx_expenses_org_supplier_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_expenses_org_supplier_date ON hms.expenses USING btree (organization_id, supplier_id, expense_date DESC, id DESC) WHERE (supplier_id IS NOT NULL);


--
-- Name: idx_goods_receipt_items_org_po_item; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_goods_receipt_items_org_po_item ON hms.goods_receipt_items USING btree (organization_id, purchase_order_item_id);


--
-- Name: idx_goods_receipts_org_status_received; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_goods_receipts_org_status_received ON hms.goods_receipts USING btree (organization_id, status, received_at DESC, id);


--
-- Name: idx_icu_assessments_stay_time; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_assessments_stay_time ON hms.icu_assessments USING btree (icu_stay_id, assessment_datetime);


--
-- Name: idx_icu_events_stay; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_events_stay ON hms.icu_clinical_events USING btree (icu_stay_id, event_datetime);


--
-- Name: idx_icu_monitoring_stay_time; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_monitoring_stay_time ON hms.icu_monitoring_records USING btree (icu_stay_id, recorded_at);


--
-- Name: idx_icu_stays_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_stays_patient ON hms.icu_stays USING btree (patient_id);


--
-- Name: idx_icu_stays_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_stays_status ON hms.icu_stays USING btree (status);


--
-- Name: idx_icu_stays_unit; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_icu_stays_unit ON hms.icu_stays USING btree (icu_unit_id);


--
-- Name: idx_insurance_claim_items_org_claim; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_insurance_claim_items_org_claim ON hms.insurance_claim_items USING btree (organization_id, claim_id);


--
-- Name: idx_insurance_eligibility_org_policy_time; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_insurance_eligibility_org_policy_time ON hms.insurance_eligibility_checks USING btree (organization_id, coverage_id, checked_at DESC);


--
-- Name: idx_invoices_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_invoices_patient ON hms.invoices USING btree (patient_id, invoice_date DESC);


--
-- Name: idx_lab_orders_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_lab_orders_patient ON hms.lab_orders USING btree (patient_id, ordered_at DESC);


--
-- Name: idx_labor_admitted_at; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_labor_admitted_at ON hms.labor_records USING btree (admitted_at);


--
-- Name: idx_labor_antenatal; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_labor_antenatal ON hms.labor_records USING btree (antenatal_id);


--
-- Name: idx_labor_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_labor_encounter ON hms.labor_records USING btree (encounter_id);


--
-- Name: idx_labor_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_labor_patient ON hms.labor_records USING btree (patient_id);


--
-- Name: idx_labor_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_labor_status ON hms.labor_records USING btree (status);


--
-- Name: idx_med_requests_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_med_requests_patient ON hms.medication_requests USING btree (patient_id, authored_at DESC);


--
-- Name: idx_newborn_birth_at; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_birth_at ON hms.newborn_records USING btree (birth_at);


--
-- Name: idx_newborn_delivery; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_delivery ON hms.newborn_records USING btree (delivery_id);


--
-- Name: idx_newborn_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_encounter ON hms.newborn_records USING btree (encounter_id);


--
-- Name: idx_newborn_labor; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_labor ON hms.newborn_records USING btree (labor_id);


--
-- Name: idx_newborn_mother; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_mother ON hms.newborn_records USING btree (mother_patient_id);


--
-- Name: idx_newborn_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_patient ON hms.newborn_records USING btree (newborn_patient_id);


--
-- Name: idx_newborn_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_newborn_status ON hms.newborn_records USING btree (status);


--
-- Name: idx_notifications_recipient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_notifications_recipient ON hms.notifications USING btree (recipient_user_id, status, created_at DESC);


--
-- Name: idx_observations_patient_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_observations_patient_date ON hms.observations USING btree (patient_id, observed_at DESC);


--
-- Name: idx_patient_coverages_org_patient_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patient_coverages_org_patient_status ON hms.patient_coverages USING btree (organization_id, patient_id, status, valid_from DESC);


--
-- Name: idx_patient_coverages_org_provider; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patient_coverages_org_provider ON hms.patient_coverages USING btree (organization_id, payer_id, status);


--
-- Name: idx_patient_identifier_value; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patient_identifier_value ON hms.patient_identifiers USING btree (identifier_type, identifier_value);


--
-- Name: idx_patient_user_links_organization; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patient_user_links_organization ON hms.patient_user_links USING btree (organization_id);


--
-- Name: idx_patient_user_links_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patient_user_links_patient ON hms.patient_user_links USING btree (patient_id);


--
-- Name: idx_patients_name; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patients_name ON hms.patients USING btree (organization_id, last_name, first_name);


--
-- Name: idx_patients_phone_search; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_patients_phone_search ON hms.patient_contacts USING btree (contact_value);


--
-- Name: idx_payments_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_payments_patient ON hms.payments USING btree (patient_id, paid_at DESC);


--
-- Name: idx_postpartum_antenatal; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_antenatal ON hms.postpartum_records USING btree (antenatal_id);


--
-- Name: idx_postpartum_assessed_at; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_assessed_at ON hms.postpartum_records USING btree (assessed_at);


--
-- Name: idx_postpartum_delivery; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_delivery ON hms.postpartum_records USING btree (delivery_id);


--
-- Name: idx_postpartum_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_encounter ON hms.postpartum_records USING btree (encounter_id);


--
-- Name: idx_postpartum_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_patient ON hms.postpartum_records USING btree (patient_id);


--
-- Name: idx_postpartum_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_postpartum_status ON hms.postpartum_records USING btree (status);


--
-- Name: idx_public_report_actions_report; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_report_actions_report ON hms.public_report_actions USING btree (report_id);


--
-- Name: idx_public_report_assignments_report; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_report_assignments_report ON hms.public_report_assignments USING btree (report_id);


--
-- Name: idx_public_report_investigations_report; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_report_investigations_report ON hms.public_report_investigations USING btree (report_id);


--
-- Name: idx_public_report_status_history_report; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_report_status_history_report ON hms.public_report_status_history USING btree (report_id, changed_at);


--
-- Name: idx_public_reports_category; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_category ON hms.public_reports USING btree (category_id);


--
-- Name: idx_public_reports_department; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_department ON hms.public_reports USING btree (department_id);


--
-- Name: idx_public_reports_facility; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_facility ON hms.public_reports USING btree (facility_id);


--
-- Name: idx_public_reports_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_patient ON hms.public_reports USING btree (patient_id);


--
-- Name: idx_public_reports_priority; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_priority ON hms.public_reports USING btree (priority);


--
-- Name: idx_public_reports_severity; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_severity ON hms.public_reports USING btree (severity);


--
-- Name: idx_public_reports_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_status ON hms.public_reports USING btree (status);


--
-- Name: idx_public_reports_submitted; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_public_reports_submitted ON hms.public_reports USING btree (submitted_at);


--
-- Name: idx_purchase_order_items_org_order; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_purchase_order_items_org_order ON hms.purchase_order_items USING btree (organization_id, purchase_order_id, id);


--
-- Name: idx_purchase_orders_org_status_ordered; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_purchase_orders_org_status_ordered ON hms.purchase_orders USING btree (organization_id, status, ordered_at DESC, id);


--
-- Name: idx_purchase_orders_org_supplier_ordered; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_purchase_orders_org_supplier_ordered ON hms.purchase_orders USING btree (organization_id, supplier_id, ordered_at DESC, id);


--
-- Name: idx_recurring_issue_category; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_recurring_issue_category ON hms.recurring_issue_cases USING btree (category_id);


--
-- Name: idx_recurring_issue_department; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_recurring_issue_department ON hms.recurring_issue_cases USING btree (department_id);


--
-- Name: idx_recurring_issue_facility; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_recurring_issue_facility ON hms.recurring_issue_cases USING btree (facility_id);


--
-- Name: idx_recurring_issue_reports_issue; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_recurring_issue_reports_issue ON hms.recurring_issue_reports USING btree (recurring_issue_id);


--
-- Name: idx_recurring_issue_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_recurring_issue_status ON hms.recurring_issue_cases USING btree (status);


--
-- Name: idx_service_requests_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_service_requests_patient ON hms.service_requests USING btree (patient_id, requested_at DESC);


--
-- Name: idx_service_requests_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_service_requests_status ON hms.service_requests USING btree (facility_id, status, request_type);


--
-- Name: idx_stock_transactions_item; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_stock_transactions_item ON hms.stock_transactions USING btree (item_id, performed_at DESC);


--
-- Name: idx_suppliers_organization_status_name; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_suppliers_organization_status_name ON hms.suppliers USING btree (organization_id, status, lower(name), id);


--
-- Name: idx_surgery_postop_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_encounter ON hms.surgery_postop_recoveries USING btree (encounter_id);


--
-- Name: idx_surgery_postop_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_patient ON hms.surgery_postop_recoveries USING btree (patient_id);


--
-- Name: idx_surgery_postop_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_procedure ON hms.surgery_postop_recoveries USING btree (procedure_id);


--
-- Name: idx_surgery_postop_request; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_request ON hms.surgery_postop_recoveries USING btree (surgery_request_id);


--
-- Name: idx_surgery_postop_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_status ON hms.surgery_postop_recoveries USING btree (status);


--
-- Name: idx_surgery_postop_theatre; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_postop_theatre ON hms.surgery_postop_recoveries USING btree (theatre_session_id);


--
-- Name: idx_surgery_preop_date; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_date ON hms.surgery_preop_assessments USING btree (assessment_date);


--
-- Name: idx_surgery_preop_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_encounter ON hms.surgery_preop_assessments USING btree (encounter_id);


--
-- Name: idx_surgery_preop_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_patient ON hms.surgery_preop_assessments USING btree (patient_id);


--
-- Name: idx_surgery_preop_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_procedure ON hms.surgery_preop_assessments USING btree (procedure_id);


--
-- Name: idx_surgery_preop_request; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_request ON hms.surgery_preop_assessments USING btree (surgery_request_id);


--
-- Name: idx_surgery_preop_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_surgery_preop_status ON hms.surgery_preop_assessments USING btree (status);


--
-- Name: idx_tasks_assignee; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_tasks_assignee ON hms.tasks USING btree (assigned_to_user_id, status, due_at);


--
-- Name: idx_theatre_sessions_encounter; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_encounter ON hms.operating_theatre_sessions USING btree (encounter_id);


--
-- Name: idx_theatre_sessions_facility; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_facility ON hms.operating_theatre_sessions USING btree (facility_id);


--
-- Name: idx_theatre_sessions_location; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_location ON hms.operating_theatre_sessions USING btree (theatre_location_id);


--
-- Name: idx_theatre_sessions_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_patient ON hms.operating_theatre_sessions USING btree (patient_id);


--
-- Name: idx_theatre_sessions_procedure; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_procedure ON hms.operating_theatre_sessions USING btree (procedure_id);


--
-- Name: idx_theatre_sessions_request; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_request ON hms.operating_theatre_sessions USING btree (surgery_request_id);


--
-- Name: idx_theatre_sessions_start; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_start ON hms.operating_theatre_sessions USING btree (scheduled_start_at);


--
-- Name: idx_theatre_sessions_status; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_theatre_sessions_status ON hms.operating_theatre_sessions USING btree (status);


--
-- Name: idx_transfers_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_transfers_patient ON hms.patient_transfers USING btree (patient_id, requested_at DESC);


--
-- Name: idx_ventilator_assignments_stay; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ventilator_assignments_stay ON hms.ventilator_assignments USING btree (icu_stay_id);


--
-- Name: idx_ventilator_settings_assignment; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX idx_ventilator_settings_assignment ON hms.ventilator_settings USING btree (ventilator_assignment_id, recorded_at);


--
-- Name: imaging_critical_events_org_report_time_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX imaging_critical_events_org_report_time_idx ON hms.imaging_critical_events USING btree (organization_id, imaging_report_id, occurred_at DESC);


--
-- Name: imaging_orders_org_status_schedule_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX imaging_orders_org_status_schedule_idx ON hms.imaging_orders USING btree (organization_id, status, scheduled_at, id);


--
-- Name: imaging_report_versions_org_report_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX imaging_report_versions_org_report_version_idx ON hms.imaging_report_versions USING btree (organization_id, imaging_report_id, version_number DESC);


--
-- Name: imaging_reports_org_status_issued_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX imaging_reports_org_status_issued_idx ON hms.imaging_reports USING btree (organization_id, status, issued_at DESC, id);


--
-- Name: imaging_reports_study_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX imaging_reports_study_key ON hms.imaging_reports USING btree (imaging_study_id);


--
-- Name: imaging_studies_org_status_date_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX imaging_studies_org_status_date_idx ON hms.imaging_studies USING btree (organization_id, status, study_date DESC, id);


--
-- Name: imaging_studies_organization_accession_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX imaging_studies_organization_accession_key ON hms.imaging_studies USING btree (organization_id, accession_number) WHERE (accession_number IS NOT NULL);


--
-- Name: imaging_studies_study_instance_uid_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX imaging_studies_study_instance_uid_key ON hms.imaging_studies USING btree (study_instance_uid) WHERE (study_instance_uid IS NOT NULL);


--
-- Name: inventory_items_organization_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX inventory_items_organization_id_id_procurement_key ON hms.inventory_items USING btree (organization_id, id);


--
-- Name: invoice_items_org_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX invoice_items_org_id_insurance_key ON hms.invoice_items USING btree (organization_id, id);


--
-- Name: invoice_items_org_invoice_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX invoice_items_org_invoice_id_insurance_key ON hms.invoice_items USING btree (organization_id, invoice_id, id);


--
-- Name: invoices_org_patient_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX invoices_org_patient_id_insurance_key ON hms.invoices USING btree (organization_id, patient_id, id);


--
-- Name: invoices_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX invoices_organization_id_id_billing_key ON hms.invoices USING btree (organization_id, id);


--
-- Name: lab_order_items_id_order_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX lab_order_items_id_order_key ON hms.lab_order_items USING btree (id, lab_order_id);


--
-- Name: lab_order_items_order_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_order_items_order_idx ON hms.lab_order_items USING btree (lab_order_id, created_at, id);


--
-- Name: lab_order_items_order_test_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX lab_order_items_order_test_key ON hms.lab_order_items USING btree (lab_order_id, test_id) WHERE (test_id IS NOT NULL);


--
-- Name: lab_orders_id_patient_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX lab_orders_id_patient_key ON hms.lab_orders USING btree (id, patient_id);


--
-- Name: lab_orders_status_ordered_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_orders_status_ordered_idx ON hms.lab_orders USING btree (status, ordered_at DESC);


--
-- Name: lab_result_versions_result_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_result_versions_result_idx ON hms.lab_result_versions USING btree (lab_result_id, version_number DESC);


--
-- Name: lab_results_critical_pending_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_results_critical_pending_idx ON hms.lab_results USING btree (created_at DESC) WHERE ((critical_result = true) AND (critical_notified_at IS NULL));


--
-- Name: lab_results_order_item_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_results_order_item_idx ON hms.lab_results USING btree (lab_order_item_id);


--
-- Name: lab_results_status_created_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX lab_results_status_created_idx ON hms.lab_results USING btree (result_status, created_at DESC);


--
-- Name: medication_administration_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX medication_administration_revisions_record_version_idx ON hms.medication_administration_revisions USING btree (medication_administration_id, version_number DESC);


--
-- Name: medication_administrations_request_schedule_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX medication_administrations_request_schedule_key ON hms.medication_administrations USING btree (medication_request_id, scheduled_at) WHERE ((medication_request_id IS NOT NULL) AND (scheduled_at IS NOT NULL) AND (status <> 'cancelled'::text));


--
-- Name: nursing_assessment_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_assessment_revisions_record_version_idx ON hms.nursing_assessment_revisions USING btree (assessment_id, version_number DESC);


--
-- Name: nursing_fluid_entries_org_admission_time_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_fluid_entries_org_admission_time_idx ON hms.nursing_fluid_entries USING btree (organization_id, admission_id, recorded_at DESC, id DESC);


--
-- Name: nursing_fluid_entries_org_patient_time_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_fluid_entries_org_patient_time_idx ON hms.nursing_fluid_entries USING btree (organization_id, patient_id, recorded_at DESC, id DESC);


--
-- Name: nursing_fluid_entry_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_fluid_entry_revisions_record_version_idx ON hms.nursing_fluid_entry_revisions USING btree (entry_id, version_number DESC);


--
-- Name: nursing_observation_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_observation_revisions_record_version_idx ON hms.nursing_observation_revisions USING btree (observation_id, version_number DESC);


--
-- Name: nursing_task_events_task_time_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_task_events_task_time_idx ON hms.nursing_task_events USING btree (task_id, occurred_at DESC, id DESC);


--
-- Name: nursing_wound_records_org_patient_time_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_wound_records_org_patient_time_idx ON hms.nursing_wound_records USING btree (organization_id, patient_id, assessed_at DESC, id DESC);


--
-- Name: nursing_wound_revisions_record_version_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX nursing_wound_revisions_record_version_idx ON hms.nursing_wound_revisions USING btree (wound_record_id, version_number DESC);


--
-- Name: patient_accounts_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX patient_accounts_organization_id_id_billing_key ON hms.patient_accounts USING btree (organization_id, id);


--
-- Name: patient_coverages_org_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX patient_coverages_org_id_insurance_key ON hms.patient_coverages USING btree (organization_id, id);


--
-- Name: patient_coverages_org_patient_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX patient_coverages_org_patient_id_insurance_key ON hms.patient_coverages USING btree (organization_id, patient_id, id);


--
-- Name: patients_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX patients_organization_id_id_billing_key ON hms.patients USING btree (organization_id, id);


--
-- Name: payers_org_id_insurance_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX payers_org_id_insurance_key ON hms.payers USING btree (organization_id, id);


--
-- Name: payments_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX payments_organization_id_id_billing_key ON hms.payments USING btree (organization_id, id);


--
-- Name: price_lists_organization_id_id_billing_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX price_lists_organization_id_id_billing_key ON hms.price_lists USING btree (organization_id, id);


--
-- Name: purchase_order_items_order_item_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX purchase_order_items_order_item_key ON hms.purchase_order_items USING btree (purchase_order_id, item_id);


--
-- Name: purchase_order_items_organization_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX purchase_order_items_organization_id_id_procurement_key ON hms.purchase_order_items USING btree (organization_id, id);


--
-- Name: purchase_orders_organization_id_id_procurement_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX purchase_orders_organization_id_id_procurement_key ON hms.purchase_orders USING btree (organization_id, id);


--
-- Name: specimens_id_order_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX specimens_id_order_key ON hms.specimens USING btree (id, lab_order_id);


--
-- Name: specimens_patient_accession_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX specimens_patient_accession_key ON hms.specimens USING btree (patient_id, accession_number) WHERE (accession_number IS NOT NULL);


--
-- Name: specimens_status_created_idx; Type: INDEX; Schema: hms; Owner: -
--

CREATE INDEX specimens_status_created_idx ON hms.specimens USING btree (status, created_at DESC);


--
-- Name: stock_transactions_procurement_receipt_item_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX stock_transactions_procurement_receipt_item_key ON hms.stock_transactions USING btree (reference_type, reference_id) WHERE ((reference_type = 'procurement_receipt_item'::text) AND (reference_id IS NOT NULL));


--
-- Name: suppliers_organization_id_id_expenses_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX suppliers_organization_id_id_expenses_key ON hms.suppliers USING btree (organization_id, id);


--
-- Name: suppliers_organization_id_id_supplier_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX suppliers_organization_id_id_supplier_key ON hms.suppliers USING btree (organization_id, id);


--
-- Name: suppliers_organization_normalized_code_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX suppliers_organization_normalized_code_key ON hms.suppliers USING btree (organization_id, upper(btrim(code))) WHERE (code IS NOT NULL);


--
-- Name: suppliers_organization_normalized_name_key; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX suppliers_organization_normalized_name_key ON hms.suppliers USING btree (organization_id, lower(regexp_replace(btrim(name), '[[:space:]]+'::text, ' '::text, 'g'::text)));


--
-- Name: uq_patient_user_links_active_self_user; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX uq_patient_user_links_active_self_user ON hms.patient_user_links USING btree (user_id) WHERE ((active = true) AND (relationship_type = 'self'::text));


--
-- Name: ux_billing_accounts_one_per_patient; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_accounts_one_per_patient ON hms.patient_accounts USING btree (organization_id, patient_id);


--
-- Name: ux_billing_allocations_idempotency; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_allocations_idempotency ON hms.payment_allocations USING btree (organization_id, payment_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: ux_billing_allocations_payment_invoice; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_allocations_payment_invoice ON hms.payment_allocations USING btree (organization_id, payment_id, invoice_id);


--
-- Name: ux_billing_charge_idempotency; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_charge_idempotency ON hms.encounter_charges USING btree (organization_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: ux_billing_charge_source; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_charge_source ON hms.encounter_charges USING btree (organization_id, source_type, source_id) WHERE ((source_type IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: ux_billing_invoice_idempotency; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_invoice_idempotency ON hms.invoices USING btree (organization_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: ux_billing_payment_idempotency; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_payment_idempotency ON hms.payments USING btree (organization_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: ux_billing_payment_provider_reference; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_payment_provider_reference ON hms.payments USING btree (organization_id, payment_method, provider_reference) WHERE ((provider_reference IS NOT NULL) AND (length(btrim(provider_reference)) > 0));


--
-- Name: ux_billing_refunds_idempotency; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_billing_refunds_idempotency ON hms.refunds USING btree (organization_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: ux_claims_org_claim_number; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_claims_org_claim_number ON hms.claims USING btree (organization_id, claim_number) WHERE (claim_number IS NOT NULL);


--
-- Name: ux_claims_org_coverage_invoice_active; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_claims_org_coverage_invoice_active ON hms.claims USING btree (organization_id, coverage_id, invoice_id) WHERE (status <> 'cancelled'::text);


--
-- Name: ux_insurance_claim_item_charge; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_insurance_claim_item_charge ON hms.insurance_claim_items USING btree (organization_id, claim_id, encounter_charge_id) WHERE (encounter_charge_id IS NOT NULL);


--
-- Name: ux_insurance_claim_item_invoice_item; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_insurance_claim_item_invoice_item ON hms.insurance_claim_items USING btree (organization_id, claim_id, invoice_item_id) WHERE (invoice_item_id IS NOT NULL);


--
-- Name: ux_payers_org_active_name; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_payers_org_active_name ON hms.payers USING btree (organization_id, lower(btrim(name))) WHERE active;


--
-- Name: ux_payers_org_provider_code; Type: INDEX; Schema: hms; Owner: -
--

CREATE UNIQUE INDEX ux_payers_org_provider_code ON hms.payers USING btree (organization_id, lower(provider_code)) WHERE (provider_code IS NOT NULL);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plan_goal_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.care_plan_goal_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plan_goal_revisions_scope_guard BEFORE INSERT ON hms.care_plan_goal_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: care_plan_interventions care_plan_interventions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plan_interventions_scope_guard BEFORE INSERT OR UPDATE ON hms.care_plan_interventions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_intervention_scope();


--
-- Name: care_plan_revisions care_plan_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plan_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.care_plan_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: care_plan_revisions care_plan_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plan_revisions_scope_guard BEFORE INSERT ON hms.care_plan_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: care_plans care_plans_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER care_plans_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.care_plans FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: clinical_handovers clinical_handovers_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER clinical_handovers_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.clinical_handovers FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: imaging_critical_events imaging_critical_events_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_critical_events_immutable_guard BEFORE DELETE OR UPDATE ON hms.imaging_critical_events FOR EACH ROW EXECUTE FUNCTION hms.reject_imaging_history_mutation();


--
-- Name: imaging_critical_events imaging_critical_events_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_critical_events_scope_guard BEFORE INSERT ON hms.imaging_critical_events FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_history_scope();


--
-- Name: imaging_orders imaging_orders_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_orders_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_orders FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_order_workflow();


--
-- Name: imaging_report_versions imaging_report_versions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_report_versions_immutable_guard BEFORE DELETE OR UPDATE ON hms.imaging_report_versions FOR EACH ROW EXECUTE FUNCTION hms.reject_imaging_history_mutation();


--
-- Name: imaging_report_versions imaging_report_versions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_report_versions_scope_guard BEFORE INSERT ON hms.imaging_report_versions FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_history_scope();


--
-- Name: imaging_reports imaging_reports_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_reports_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_reports FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_report_workflow();


--
-- Name: imaging_studies imaging_studies_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER imaging_studies_workflow_guard BEFORE INSERT OR UPDATE ON hms.imaging_studies FOR EACH ROW EXECUTE FUNCTION hms.enforce_imaging_study_workflow();


--
-- Name: insurance_claim_items insurance_claim_item_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER insurance_claim_item_workflow_guard BEFORE INSERT OR DELETE OR UPDATE ON hms.insurance_claim_items FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_claim_item_workflow();


--
-- Name: claims insurance_claim_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER insurance_claim_workflow_guard BEFORE INSERT OR DELETE OR UPDATE ON hms.claims FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_claim_workflow();


--
-- Name: insurance_eligibility_checks insurance_eligibility_immutable; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER insurance_eligibility_immutable BEFORE INSERT OR DELETE OR UPDATE ON hms.insurance_eligibility_checks FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_eligibility_immutable();


--
-- Name: patient_coverages insurance_policy_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER insurance_policy_workflow_guard BEFORE INSERT OR DELETE OR UPDATE ON hms.patient_coverages FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_policy_workflow();


--
-- Name: payers insurance_provider_workflow_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER insurance_provider_workflow_guard BEFORE INSERT OR DELETE OR UPDATE ON hms.payers FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_provider_workflow();


--
-- Name: lab_order_items lab_order_items_organization_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER lab_order_items_organization_guard BEFORE INSERT OR UPDATE OF lab_order_id, test_id ON hms.lab_order_items FOR EACH ROW EXECUTE FUNCTION hms.enforce_lab_order_item_organization();


--
-- Name: medication_administration_revisions medication_administration_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER medication_administration_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.medication_administration_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: medication_administration_revisions medication_administration_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER medication_administration_revisions_scope_guard BEFORE INSERT ON hms.medication_administration_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: medication_administrations medication_administrations_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER medication_administrations_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.medication_administrations FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_assessment_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.nursing_assessment_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_assessment_revisions_scope_guard BEFORE INSERT ON hms.nursing_assessment_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: nursing_assessments nursing_assessments_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_assessments_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_assessments FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: nursing_fluid_entries nursing_fluid_entries_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_fluid_entries_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_fluid_entries FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_fluid_entry_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.nursing_fluid_entry_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_fluid_entry_revisions_scope_guard BEFORE INSERT ON hms.nursing_fluid_entry_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: nursing_observation_revisions nursing_observation_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_observation_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.nursing_observation_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: nursing_observation_revisions nursing_observation_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_observation_revisions_scope_guard BEFORE INSERT ON hms.nursing_observation_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: nursing_task_events nursing_task_events_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_task_events_immutable_guard BEFORE DELETE OR UPDATE ON hms.nursing_task_events FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: nursing_task_events nursing_task_events_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_task_events_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_task_events FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_task_event_scope();


--
-- Name: nursing_tasks nursing_tasks_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_tasks_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_tasks FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: nursing_wound_records nursing_wound_records_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_wound_records_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.nursing_wound_records FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: nursing_wound_revisions nursing_wound_revisions_immutable_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_wound_revisions_immutable_guard BEFORE DELETE OR UPDATE ON hms.nursing_wound_revisions FOR EACH ROW EXECUTE FUNCTION hms.reject_nursing_history_mutation();


--
-- Name: nursing_wound_revisions nursing_wound_revisions_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER nursing_wound_revisions_scope_guard BEFORE INSERT ON hms.nursing_wound_revisions FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_history_scope();


--
-- Name: observations observations_nursing_scope_guard; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER observations_nursing_scope_guard BEFORE INSERT OR UPDATE ON hms.observations FOR EACH ROW EXECUTE FUNCTION hms.enforce_nursing_record_scope();


--
-- Name: goods_receipt_items procurement_goods_receipt_item_validate; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_goods_receipt_item_validate BEFORE INSERT OR DELETE OR UPDATE ON hms.goods_receipt_items FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_goods_receipt_item();


--
-- Name: goods_receipts procurement_goods_receipt_validate; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_goods_receipt_validate BEFORE INSERT OR DELETE OR UPDATE ON hms.goods_receipts FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_goods_receipt();


--
-- Name: goods_receipts procurement_goods_receipts_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_goods_receipts_updated_at BEFORE UPDATE ON hms.goods_receipts FOR EACH ROW EXECUTE FUNCTION hms.procurement_set_updated_at();


--
-- Name: purchase_order_items procurement_purchase_order_item_totals; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_purchase_order_item_totals AFTER INSERT OR DELETE OR UPDATE ON hms.purchase_order_items FOR EACH ROW EXECUTE FUNCTION hms.procurement_recalculate_purchase_order();


--
-- Name: purchase_order_items procurement_purchase_order_item_validate; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_purchase_order_item_validate BEFORE INSERT OR DELETE OR UPDATE ON hms.purchase_order_items FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_purchase_order_item();


--
-- Name: purchase_orders procurement_purchase_order_validate; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_purchase_order_validate BEFORE INSERT OR DELETE OR UPDATE ON hms.purchase_orders FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_purchase_order();


--
-- Name: purchase_orders procurement_purchase_orders_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER procurement_purchase_orders_updated_at BEFORE UPDATE ON hms.purchase_orders FOR EACH ROW EXECUTE FUNCTION hms.procurement_set_updated_at();


--
-- Name: suppliers suppliers_set_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER suppliers_set_updated_at BEFORE UPDATE ON hms.suppliers FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: goods_receipts suppliers_validate_goods_receipt_supplier; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER suppliers_validate_goods_receipt_supplier BEFORE INSERT OR UPDATE OF inventory_location_id, purchase_order_id, supplier_id ON hms.goods_receipts FOR EACH ROW EXECUTE FUNCTION hms.enforce_goods_receipt_supplier_scope();


--
-- Name: inventory_batches suppliers_validate_inventory_batch_supplier; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER suppliers_validate_inventory_batch_supplier BEFORE INSERT OR UPDATE OF item_id, supplier_id ON hms.inventory_batches FOR EACH ROW EXECUTE FUNCTION hms.enforce_inventory_batch_supplier_scope();


--
-- Name: purchase_orders suppliers_validate_purchase_order_supplier; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER suppliers_validate_purchase_order_supplier BEFORE INSERT OR UPDATE OF organization_id, supplier_id ON hms.purchase_orders FOR EACH ROW EXECUTE FUNCTION hms.enforce_purchase_order_supplier_scope();


--
-- Name: admissions trg_admissions_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_admissions_updated_at BEFORE UPDATE ON hms.admissions FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: ambulance_requests trg_ambulance_requests_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_ambulance_requests_updated_at BEFORE UPDATE ON hms.ambulance_requests FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: ambulance_transports trg_ambulance_transports_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_ambulance_transports_updated_at BEFORE UPDATE ON hms.ambulance_transports FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: ambulances trg_ambulances_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_ambulances_updated_at BEFORE UPDATE ON hms.ambulances FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: anesthesia_assessments trg_anesthesia_assess_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_anesthesia_assess_updated_at BEFORE UPDATE ON hms.anesthesia_assessments FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: anesthesia_records trg_anesthesia_records_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_anesthesia_records_updated_at BEFORE UPDATE ON hms.anesthesia_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: anesthesia_recoveries trg_anesthesia_recoveries_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_anesthesia_recoveries_updated_at BEFORE UPDATE ON hms.anesthesia_recoveries FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: antenatal_records trg_antenatal_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_antenatal_updated_at BEFORE UPDATE ON hms.antenatal_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: app_users trg_app_users_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_app_users_updated_at BEFORE UPDATE ON hms.app_users FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: appointments trg_appointments_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_appointments_updated_at BEFORE UPDATE ON hms.appointments FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: payment_allocations trg_billing_allocation_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_allocation_mutation BEFORE DELETE OR UPDATE ON hms.payment_allocations FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_allocation_mutation();


--
-- Name: encounter_charges trg_billing_charge_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_charge_mutation BEFORE DELETE OR UPDATE ON hms.encounter_charges FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_charge_mutation();


--
-- Name: billing_discounts trg_billing_discount_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_discount_mutation BEFORE DELETE OR UPDATE ON hms.billing_discounts FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_discount_mutation();


--
-- Name: invoice_items trg_billing_invoice_item_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_invoice_item_mutation BEFORE INSERT OR DELETE OR UPDATE ON hms.invoice_items FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_invoice_item_mutation();


--
-- Name: invoices trg_billing_invoice_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_invoice_mutation BEFORE DELETE OR UPDATE ON hms.invoices FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_invoice_mutation();


--
-- Name: payments trg_billing_payment_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_payment_mutation BEFORE DELETE OR UPDATE ON hms.payments FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_payment_mutation();


--
-- Name: price_list_items trg_billing_price_item_history; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_price_item_history BEFORE DELETE OR UPDATE ON hms.price_list_items FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_price_item_history();


--
-- Name: price_list_items trg_billing_price_item_scope_overlap; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_price_item_scope_overlap BEFORE INSERT OR UPDATE ON hms.price_list_items FOR EACH ROW EXECUTE FUNCTION hms.billing_assert_price_scope_and_overlap();


--
-- Name: price_lists trg_billing_price_list_overlap; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_price_list_overlap BEFORE UPDATE OF active, effective_from, effective_to, currency ON hms.price_lists FOR EACH ROW EXECUTE FUNCTION hms.billing_assert_price_list_update();


--
-- Name: refunds trg_billing_refund_mutation; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_refund_mutation BEFORE DELETE OR UPDATE ON hms.refunds FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_refund_mutation();


--
-- Name: refunds trg_billing_refunds_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_billing_refunds_updated_at BEFORE UPDATE ON hms.refunds FOR EACH ROW EXECUTE FUNCTION hms.billing_set_refund_updated_at();


--
-- Name: care_plans trg_care_plans_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_care_plans_updated_at BEFORE UPDATE ON hms.care_plans FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: claims trg_claims_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_claims_updated_at BEFORE UPDATE ON hms.claims FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: clinical_notes trg_clinical_notes_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_clinical_notes_updated_at BEFORE UPDATE ON hms.clinical_notes FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: delivery_records trg_delivery_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_delivery_updated_at BEFORE UPDATE ON hms.delivery_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: departments trg_departments_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_departments_updated_at BEFORE UPDATE ON hms.departments FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: encounters trg_encounters_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_encounters_updated_at BEFORE UPDATE ON hms.encounters FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: expense_events trg_expense_events_immutable; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_expense_events_immutable BEFORE DELETE OR UPDATE ON hms.expense_events FOR EACH ROW EXECUTE FUNCTION hms.prevent_expense_event_mutation();


--
-- Name: expenses trg_expenses_guard_workflow; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_expenses_guard_workflow BEFORE DELETE OR UPDATE ON hms.expenses FOR EACH ROW EXECUTE FUNCTION hms.guard_expense_workflow();


--
-- Name: facilities trg_facilities_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_facilities_updated_at BEFORE UPDATE ON hms.facilities FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: icu_beds trg_icu_beds_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_icu_beds_updated_at BEFORE UPDATE ON hms.icu_beds FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: icu_stays trg_icu_stays_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_icu_stays_updated_at BEFORE UPDATE ON hms.icu_stays FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: icu_units trg_icu_units_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_icu_units_updated_at BEFORE UPDATE ON hms.icu_units FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: invoices trg_invoices_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON hms.invoices FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: lab_results trg_lab_results_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_lab_results_updated_at BEFORE UPDATE ON hms.lab_results FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: labor_records trg_labor_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_labor_updated_at BEFORE UPDATE ON hms.labor_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: locations trg_locations_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_locations_updated_at BEFORE UPDATE ON hms.locations FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: medication_requests trg_medication_requests_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_medication_requests_updated_at BEFORE UPDATE ON hms.medication_requests FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: newborn_records trg_newborn_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_newborn_updated_at BEFORE UPDATE ON hms.newborn_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: organizations trg_organizations_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_organizations_updated_at BEFORE UPDATE ON hms.organizations FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: patient_coverages trg_patient_coverages_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_patient_coverages_updated_at BEFORE UPDATE ON hms.patient_coverages FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: patient_transfers trg_patient_transfers_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_patient_transfers_updated_at BEFORE UPDATE ON hms.patient_transfers FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: patient_user_links trg_patient_user_links_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_patient_user_links_updated_at BEFORE UPDATE ON hms.patient_user_links FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: patients trg_patients_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_patients_updated_at BEFORE UPDATE ON hms.patients FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: payers trg_payers_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_payers_updated_at BEFORE UPDATE ON hms.payers FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: postpartum_records trg_postpartum_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_postpartum_updated_at BEFORE UPDATE ON hms.postpartum_records FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: public_reports trg_public_reports_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_public_reports_updated_at BEFORE UPDATE ON hms.public_reports FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: recurring_issue_cases trg_recurring_issue_cases_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_recurring_issue_cases_updated_at BEFORE UPDATE ON hms.recurring_issue_cases FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: service_requests trg_service_requests_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_service_requests_updated_at BEFORE UPDATE ON hms.service_requests FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: staff trg_staff_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_staff_updated_at BEFORE UPDATE ON hms.staff FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: surgery_postop_recoveries trg_surgery_postop_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_surgery_postop_updated_at BEFORE UPDATE ON hms.surgery_postop_recoveries FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: surgery_preop_assessments trg_surgery_preop_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_surgery_preop_updated_at BEFORE UPDATE ON hms.surgery_preop_assessments FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: operating_theatre_sessions trg_theatre_sessions_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_theatre_sessions_updated_at BEFORE UPDATE ON hms.operating_theatre_sessions FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: patient_user_links trg_validate_patient_user_link; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_validate_patient_user_link BEFORE INSERT OR UPDATE ON hms.patient_user_links FOR EACH ROW EXECUTE FUNCTION hms.validate_patient_user_link();


--
-- Name: ventilators trg_ventilators_updated_at; Type: TRIGGER; Schema: hms; Owner: -
--

CREATE TRIGGER trg_ventilators_updated_at BEFORE UPDATE ON hms.ventilators FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();


--
-- Name: admissions admissions_admitted_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.admissions
    ADD CONSTRAINT admissions_admitted_by_staff_id_fkey FOREIGN KEY (admitted_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: admissions admissions_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.admissions
    ADD CONSTRAINT admissions_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: admissions admissions_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.admissions
    ADD CONSTRAINT admissions_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: allergies allergies_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.allergies
    ADD CONSTRAINT allergies_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: allergies allergies_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.allergies
    ADD CONSTRAINT allergies_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: allergies allergies_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.allergies
    ADD CONSTRAINT allergies_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.staff(id);


--
-- Name: ambulance_checks ambulance_checks_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_checks
    ADD CONSTRAINT ambulance_checks_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_checks ambulance_checks_performed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_checks
    ADD CONSTRAINT ambulance_checks_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES hms.staff(id);


--
-- Name: ambulance_crew_assignments ambulance_crew_assignments_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_crew_assignments
    ADD CONSTRAINT ambulance_crew_assignments_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_crew_assignments ambulance_crew_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_crew_assignments
    ADD CONSTRAINT ambulance_crew_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: ambulance_dispatches ambulance_dispatches_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_dispatches
    ADD CONSTRAINT ambulance_dispatches_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_dispatches ambulance_dispatches_ambulance_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_dispatches
    ADD CONSTRAINT ambulance_dispatches_ambulance_request_id_fkey FOREIGN KEY (ambulance_request_id) REFERENCES hms.ambulance_requests(id);


--
-- Name: ambulance_dispatches ambulance_dispatches_dispatch_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_dispatches
    ADD CONSTRAINT ambulance_dispatches_dispatch_staff_id_fkey FOREIGN KEY (dispatch_staff_id) REFERENCES hms.staff(id);


--
-- Name: ambulance_equipment ambulance_equipment_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_equipment
    ADD CONSTRAINT ambulance_equipment_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_equipment ambulance_equipment_asset_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_equipment
    ADD CONSTRAINT ambulance_equipment_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES hms.assets(id);


--
-- Name: ambulance_equipment ambulance_equipment_checked_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_equipment
    ADD CONSTRAINT ambulance_equipment_checked_by_fkey FOREIGN KEY (checked_by) REFERENCES hms.staff(id);


--
-- Name: ambulance_events ambulance_events_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_events
    ADD CONSTRAINT ambulance_events_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_events ambulance_events_ambulance_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_events
    ADD CONSTRAINT ambulance_events_ambulance_request_id_fkey FOREIGN KEY (ambulance_request_id) REFERENCES hms.ambulance_requests(id);


--
-- Name: ambulance_events ambulance_events_ambulance_transport_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_events
    ADD CONSTRAINT ambulance_events_ambulance_transport_id_fkey FOREIGN KEY (ambulance_transport_id) REFERENCES hms.ambulance_transports(id);


--
-- Name: ambulance_events ambulance_events_reported_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_events
    ADD CONSTRAINT ambulance_events_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES hms.app_users(id);


--
-- Name: ambulance_handovers ambulance_handovers_ambulance_transport_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_ambulance_transport_id_fkey FOREIGN KEY (ambulance_transport_id) REFERENCES hms.ambulance_transports(id);


--
-- Name: ambulance_handovers ambulance_handovers_handed_over_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_handed_over_by_fkey FOREIGN KEY (handed_over_by) REFERENCES hms.staff(id);


--
-- Name: ambulance_handovers ambulance_handovers_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: ambulance_handovers ambulance_handovers_received_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_received_by_fkey FOREIGN KEY (received_by) REFERENCES hms.staff(id);


--
-- Name: ambulance_handovers ambulance_handovers_receiving_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_receiving_department_id_fkey FOREIGN KEY (receiving_department_id) REFERENCES hms.departments(id);


--
-- Name: ambulance_handovers ambulance_handovers_receiving_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_handovers
    ADD CONSTRAINT ambulance_handovers_receiving_facility_id_fkey FOREIGN KEY (receiving_facility_id) REFERENCES hms.facilities(id);


--
-- Name: ambulance_requests ambulance_requests_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: ambulance_requests ambulance_requests_destination_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_destination_facility_id_fkey FOREIGN KEY (destination_facility_id) REFERENCES hms.facilities(id);


--
-- Name: ambulance_requests ambulance_requests_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: ambulance_requests ambulance_requests_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: ambulance_requests ambulance_requests_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: ambulance_requests ambulance_requests_pickup_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_pickup_facility_id_fkey FOREIGN KEY (pickup_facility_id) REFERENCES hms.facilities(id);


--
-- Name: ambulance_requests ambulance_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_requests
    ADD CONSTRAINT ambulance_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES hms.app_users(id);


--
-- Name: ambulance_transports ambulance_transports_ambulance_dispatch_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_transports
    ADD CONSTRAINT ambulance_transports_ambulance_dispatch_id_fkey FOREIGN KEY (ambulance_dispatch_id) REFERENCES hms.ambulance_dispatches(id);


--
-- Name: ambulance_transports ambulance_transports_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_transports
    ADD CONSTRAINT ambulance_transports_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: ambulance_usage_logs ambulance_usage_logs_ambulance_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_usage_logs
    ADD CONSTRAINT ambulance_usage_logs_ambulance_id_fkey FOREIGN KEY (ambulance_id) REFERENCES hms.ambulances(id);


--
-- Name: ambulance_usage_logs ambulance_usage_logs_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulance_usage_logs
    ADD CONSTRAINT ambulance_usage_logs_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.app_users(id);


--
-- Name: ambulances ambulances_asset_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulances
    ADD CONSTRAINT ambulances_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES hms.assets(id);


--
-- Name: ambulances ambulances_base_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulances
    ADD CONSTRAINT ambulances_base_location_id_fkey FOREIGN KEY (base_location_id) REFERENCES hms.locations(id);


--
-- Name: ambulances ambulances_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ambulances
    ADD CONSTRAINT ambulances_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_assessor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_assessor_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_consent_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_consent_fkey FOREIGN KEY (consent_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_request_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_request_fkey FOREIGN KEY (surgery_request_id) REFERENCES hms.service_requests(id);


--
-- Name: anesthesia_assessments anesthesia_assessments_theatre_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_assessments
    ADD CONSTRAINT anesthesia_assessments_theatre_fkey FOREIGN KEY (theatre_session_id) REFERENCES hms.operating_theatre_sessions(id);


--
-- Name: anesthesia_records anesthesia_records_assessment_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_assessment_fkey FOREIGN KEY (anesthesia_assessment_id) REFERENCES hms.anesthesia_assessments(id);


--
-- Name: anesthesia_records anesthesia_records_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: anesthesia_records anesthesia_records_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: anesthesia_records anesthesia_records_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: anesthesia_records anesthesia_records_request_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_request_fkey FOREIGN KEY (surgery_request_id) REFERENCES hms.service_requests(id);


--
-- Name: anesthesia_records anesthesia_records_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_staff_fkey FOREIGN KEY (anesthetist_staff_id) REFERENCES hms.staff(id);


--
-- Name: anesthesia_records anesthesia_records_theatre_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_records
    ADD CONSTRAINT anesthesia_records_theatre_fkey FOREIGN KEY (theatre_session_id) REFERENCES hms.operating_theatre_sessions(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_location_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_location_fkey FOREIGN KEY (recovery_location_id) REFERENCES hms.locations(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_record_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_record_fkey FOREIGN KEY (anesthesia_record_id) REFERENCES hms.anesthesia_records(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_staff_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: anesthesia_recoveries anesthesia_recoveries_theatre_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.anesthesia_recoveries
    ADD CONSTRAINT anesthesia_recoveries_theatre_fkey FOREIGN KEY (theatre_session_id) REFERENCES hms.operating_theatre_sessions(id);


--
-- Name: antenatal_records antenatal_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.antenatal_records
    ADD CONSTRAINT antenatal_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: antenatal_records antenatal_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.antenatal_records
    ADD CONSTRAINT antenatal_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: antenatal_records antenatal_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.antenatal_records
    ADD CONSTRAINT antenatal_staff_fkey FOREIGN KEY (attending_staff_id) REFERENCES hms.staff(id);


--
-- Name: appointments appointments_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: appointments appointments_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: appointments appointments_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: appointments appointments_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: appointments appointments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: appointments appointments_provider_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.appointments
    ADD CONSTRAINT appointments_provider_staff_id_fkey FOREIGN KEY (provider_staff_id) REFERENCES hms.staff(id);


--
-- Name: asset_maintenance asset_maintenance_asset_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.asset_maintenance
    ADD CONSTRAINT asset_maintenance_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES hms.assets(id);


--
-- Name: asset_maintenance asset_maintenance_performed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.asset_maintenance
    ADD CONSTRAINT asset_maintenance_performed_by_staff_id_fkey FOREIGN KEY (performed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: assets assets_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: assets assets_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: assets assets_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: assets assets_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.assets
    ADD CONSTRAINT assets_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: attendance attendance_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.attendance
    ADD CONSTRAINT attendance_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: attendance attendance_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.attendance
    ADD CONSTRAINT attendance_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: audit_logs audit_logs_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs
    ADD CONSTRAINT audit_logs_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: audit_logs audit_logs_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs
    ADD CONSTRAINT audit_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: audit_logs audit_logs_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs
    ADD CONSTRAINT audit_logs_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: audit_logs audit_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.audit_logs
    ADD CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES hms.app_users(id);


--
-- Name: authority_report_access authority_report_access_authority_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_access
    ADD CONSTRAINT authority_report_access_authority_id_fkey FOREIGN KEY (authority_id) REFERENCES hms.reporting_authorities(id) ON DELETE CASCADE;


--
-- Name: authority_report_access authority_report_access_category_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_access
    ADD CONSTRAINT authority_report_access_category_id_fkey FOREIGN KEY (category_id) REFERENCES hms.public_report_categories(id);


--
-- Name: authority_report_access authority_report_access_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_access
    ADD CONSTRAINT authority_report_access_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: authority_report_access authority_report_access_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_access
    ADD CONSTRAINT authority_report_access_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: authority_report_submissions authority_report_submissions_authority_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_submissions
    ADD CONSTRAINT authority_report_submissions_authority_id_fkey FOREIGN KEY (authority_id) REFERENCES hms.reporting_authorities(id);


--
-- Name: authority_report_submissions authority_report_submissions_recurring_issue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_submissions
    ADD CONSTRAINT authority_report_submissions_recurring_issue_id_fkey FOREIGN KEY (recurring_issue_id) REFERENCES hms.recurring_issue_cases(id);


--
-- Name: authority_report_submissions authority_report_submissions_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_submissions
    ADD CONSTRAINT authority_report_submissions_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id);


--
-- Name: authority_report_submissions authority_report_submissions_submitted_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.authority_report_submissions
    ADD CONSTRAINT authority_report_submissions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES hms.app_users(id);


--
-- Name: bed_assignments bed_assignments_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.bed_assignments
    ADD CONSTRAINT bed_assignments_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: bed_assignments bed_assignments_assigned_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.bed_assignments
    ADD CONSTRAINT bed_assignments_assigned_by_staff_id_fkey FOREIGN KEY (assigned_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: bed_assignments bed_assignments_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.bed_assignments
    ADD CONSTRAINT bed_assignments_bed_id_fkey FOREIGN KEY (bed_id) REFERENCES hms.beds(id);


--
-- Name: bed_assignments bed_assignments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.bed_assignments
    ADD CONSTRAINT bed_assignments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: beds beds_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.beds
    ADD CONSTRAINT beds_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: beds beds_room_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.beds
    ADD CONSTRAINT beds_room_id_fkey FOREIGN KEY (room_id) REFERENCES hms.rooms(id);


--
-- Name: beds beds_ward_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.beds
    ADD CONSTRAINT beds_ward_id_fkey FOREIGN KEY (ward_id) REFERENCES hms.wards(id);


--
-- Name: payment_allocations billing_allocation_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT billing_allocation_actor_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: payment_allocations billing_allocation_invoice_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT billing_allocation_invoice_tenant_fkey FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: payment_allocations billing_allocation_payment_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT billing_allocation_payment_tenant_fkey FOREIGN KEY (organization_id, payment_id) REFERENCES hms.payments(organization_id, id);


--
-- Name: encounter_charges billing_charge_actor_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_actor_staff_fkey FOREIGN KEY (charged_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: encounter_charges billing_charge_actor_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_actor_user_fkey FOREIGN KEY (charged_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: encounter_charges billing_charge_admission_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_admission_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: encounter_charges billing_charge_catalog_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_catalog_tenant_fkey FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id);


--
-- Name: encounter_charges billing_charge_invoice_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_invoice_tenant_fkey FOREIGN KEY (organization_id, reserved_invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: encounter_charges billing_charge_patient_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT billing_charge_patient_tenant_fkey FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id);


--
-- Name: billing_discounts billing_discount_invoice_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discount_invoice_tenant_fkey FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: billing_discounts billing_discounts_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: billing_discounts billing_discounts_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: billing_discounts billing_discounts_rejected_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_rejected_by_user_id_fkey FOREIGN KEY (rejected_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: billing_discounts billing_discounts_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_discounts
    ADD CONSTRAINT billing_discounts_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: invoices billing_invoice_account_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_account_tenant_fkey FOREIGN KEY (organization_id, patient_account_id) REFERENCES hms.patient_accounts(organization_id, id);


--
-- Name: invoices billing_invoice_cancelled_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_cancelled_user_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: invoices billing_invoice_corrects_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_corrects_tenant_fkey FOREIGN KEY (organization_id, corrects_invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: invoices billing_invoice_created_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_created_user_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: invoices billing_invoice_facility_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_facility_tenant_fkey FOREIGN KEY (organization_id, facility_id) REFERENCES hms.facilities(organization_id, id);


--
-- Name: invoices billing_invoice_finalized_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_finalized_user_fkey FOREIGN KEY (finalized_by) REFERENCES hms.app_users(id);


--
-- Name: invoices billing_invoice_issued_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_issued_user_fkey FOREIGN KEY (issued_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: invoice_items billing_invoice_item_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT billing_invoice_item_actor_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: invoice_items billing_invoice_item_catalog_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT billing_invoice_item_catalog_tenant_fkey FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id);


--
-- Name: invoice_items billing_invoice_item_charge_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT billing_invoice_item_charge_tenant_fkey FOREIGN KEY (organization_id, encounter_charge_id) REFERENCES hms.encounter_charges(organization_id, id);


--
-- Name: invoice_items billing_invoice_item_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT billing_invoice_item_tenant_fkey FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: invoices billing_invoice_patient_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT billing_invoice_patient_tenant_fkey FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id);


--
-- Name: billing_number_sequences billing_number_sequences_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.billing_number_sequences
    ADD CONSTRAINT billing_number_sequences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: payments billing_payment_created_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT billing_payment_created_user_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: payments billing_payment_invoice_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT billing_payment_invoice_tenant_fkey FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: payments billing_payment_patient_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT billing_payment_patient_tenant_fkey FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id);


--
-- Name: payments billing_payment_reversed_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT billing_payment_reversed_user_fkey FOREIGN KEY (reversed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: price_list_items billing_price_item_charge_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT billing_price_item_charge_tenant_fkey FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id);


--
-- Name: price_list_items billing_price_item_created_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT billing_price_item_created_user_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: price_list_items billing_price_item_list_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT billing_price_item_list_tenant_fkey FOREIGN KEY (organization_id, price_list_id) REFERENCES hms.price_lists(organization_id, id);


--
-- Name: price_lists billing_price_list_created_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_lists
    ADD CONSTRAINT billing_price_list_created_user_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: refunds billing_refund_invoice_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT billing_refund_invoice_tenant_fkey FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id);


--
-- Name: refunds billing_refund_patient_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT billing_refund_patient_tenant_fkey FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id);


--
-- Name: refunds billing_refund_payment_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT billing_refund_payment_tenant_fkey FOREIGN KEY (organization_id, payment_id) REFERENCES hms.payments(organization_id, id);


--
-- Name: refunds billing_refund_rejected_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT billing_refund_rejected_user_fkey FOREIGN KEY (rejected_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: blood_crossmatches blood_crossmatches_blood_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_crossmatches
    ADD CONSTRAINT blood_crossmatches_blood_request_id_fkey FOREIGN KEY (blood_request_id) REFERENCES hms.blood_requests(id);


--
-- Name: blood_crossmatches blood_crossmatches_blood_unit_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_crossmatches
    ADD CONSTRAINT blood_crossmatches_blood_unit_id_fkey FOREIGN KEY (blood_unit_id) REFERENCES hms.blood_units(id);


--
-- Name: blood_crossmatches blood_crossmatches_tested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_crossmatches
    ADD CONSTRAINT blood_crossmatches_tested_by_staff_id_fkey FOREIGN KEY (tested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_donations blood_donations_collected_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donations
    ADD CONSTRAINT blood_donations_collected_by_staff_id_fkey FOREIGN KEY (collected_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_donations blood_donations_donor_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donations
    ADD CONSTRAINT blood_donations_donor_id_fkey FOREIGN KEY (donor_id) REFERENCES hms.blood_donors(id);


--
-- Name: blood_donations blood_donations_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donations
    ADD CONSTRAINT blood_donations_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: blood_donors blood_donors_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_donors
    ADD CONSTRAINT blood_donors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: blood_issues blood_issues_blood_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_blood_request_id_fkey FOREIGN KEY (blood_request_id) REFERENCES hms.blood_requests(id);


--
-- Name: blood_issues blood_issues_blood_unit_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_blood_unit_id_fkey FOREIGN KEY (blood_unit_id) REFERENCES hms.blood_units(id);


--
-- Name: blood_issues blood_issues_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: blood_issues blood_issues_issued_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_issued_by_staff_id_fkey FOREIGN KEY (issued_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_issues blood_issues_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: blood_issues blood_issues_received_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_issues
    ADD CONSTRAINT blood_issues_received_by_staff_id_fkey FOREIGN KEY (received_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_requests blood_requests_approved_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_requests
    ADD CONSTRAINT blood_requests_approved_by_staff_id_fkey FOREIGN KEY (approved_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_requests blood_requests_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_requests
    ADD CONSTRAINT blood_requests_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: blood_requests blood_requests_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_requests
    ADD CONSTRAINT blood_requests_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: blood_requests blood_requests_requested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_requests
    ADD CONSTRAINT blood_requests_requested_by_staff_id_fkey FOREIGN KEY (requested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: blood_units blood_units_donation_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_units
    ADD CONSTRAINT blood_units_donation_id_fkey FOREIGN KEY (donation_id) REFERENCES hms.blood_donations(id);


--
-- Name: blood_units blood_units_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_units
    ADD CONSTRAINT blood_units_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: blood_units blood_units_storage_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.blood_units
    ADD CONSTRAINT blood_units_storage_location_id_fkey FOREIGN KEY (storage_location_id) REFERENCES hms.locations(id);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goal_revisions
    ADD CONSTRAINT care_plan_goal_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goal_revisions
    ADD CONSTRAINT care_plan_goal_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: care_plan_goal_revisions care_plan_goal_revisions_goal_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goal_revisions
    ADD CONSTRAINT care_plan_goal_revisions_goal_id_fkey FOREIGN KEY (goal_id) REFERENCES hms.care_plan_goals(id);


--
-- Name: care_plan_goals care_plan_goals_care_plan_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goals
    ADD CONSTRAINT care_plan_goals_care_plan_id_fkey FOREIGN KEY (care_plan_id) REFERENCES hms.care_plans(id) ON DELETE CASCADE;


--
-- Name: care_plan_goals care_plan_goals_created_by_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goals
    ADD CONSTRAINT care_plan_goals_created_by_staff_fkey FOREIGN KEY (created_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plan_goals care_plan_goals_created_by_user_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_goals
    ADD CONSTRAINT care_plan_goals_created_by_user_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: care_plan_interventions care_plan_interventions_assigned_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_interventions
    ADD CONSTRAINT care_plan_interventions_assigned_to_staff_id_fkey FOREIGN KEY (assigned_to_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plan_interventions care_plan_interventions_care_plan_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_interventions
    ADD CONSTRAINT care_plan_interventions_care_plan_id_fkey FOREIGN KEY (care_plan_id) REFERENCES hms.care_plans(id);


--
-- Name: care_plan_interventions care_plan_interventions_created_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_interventions
    ADD CONSTRAINT care_plan_interventions_created_by_staff_id_fkey FOREIGN KEY (created_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plan_interventions care_plan_interventions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_interventions
    ADD CONSTRAINT care_plan_interventions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: care_plan_revisions care_plan_revisions_care_plan_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_revisions
    ADD CONSTRAINT care_plan_revisions_care_plan_id_fkey FOREIGN KEY (care_plan_id) REFERENCES hms.care_plans(id);


--
-- Name: care_plan_revisions care_plan_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_revisions
    ADD CONSTRAINT care_plan_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plan_revisions care_plan_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plan_revisions
    ADD CONSTRAINT care_plan_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: care_plans care_plans_author_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plans
    ADD CONSTRAINT care_plans_author_staff_id_fkey FOREIGN KEY (author_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plans care_plans_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plans
    ADD CONSTRAINT care_plans_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: care_plans care_plans_owner_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plans
    ADD CONSTRAINT care_plans_owner_staff_fkey FOREIGN KEY (owner_staff_id) REFERENCES hms.staff(id);


--
-- Name: care_plans care_plans_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.care_plans
    ADD CONSTRAINT care_plans_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: charge_catalog charge_catalog_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.charge_catalog
    ADD CONSTRAINT charge_catalog_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: charge_catalog charge_catalog_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.charge_catalog
    ADD CONSTRAINT charge_catalog_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: claims claims_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_cancelled_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_cancelled_by_user_id_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_coverage_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_coverage_id_fkey FOREIGN KEY (coverage_id) REFERENCES hms.patient_coverages(id);


--
-- Name: claims claims_coverage_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_coverage_org_fk FOREIGN KEY (organization_id, coverage_id) REFERENCES hms.patient_coverages(organization_id, id) ON DELETE RESTRICT;


--
-- Name: claims claims_coverage_patient_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_coverage_patient_org_fk FOREIGN KEY (organization_id, patient_id, coverage_id) REFERENCES hms.patient_coverages(organization_id, patient_id, id) ON DELETE RESTRICT;


--
-- Name: claims claims_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: claims claims_invoice_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES hms.invoices(id);


--
-- Name: claims claims_invoice_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_invoice_org_fk FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) ON DELETE RESTRICT;


--
-- Name: claims claims_invoice_patient_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_invoice_patient_org_fk FOREIGN KEY (organization_id, patient_id, invoice_id) REFERENCES hms.invoices(organization_id, patient_id, id) ON DELETE RESTRICT;


--
-- Name: claims claims_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: claims claims_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: claims claims_patient_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_patient_org_fk FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) ON DELETE RESTRICT;


--
-- Name: claims claims_rejected_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_rejected_by_user_id_fkey FOREIGN KEY (rejected_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_submitted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_submitted_by_user_id_fkey FOREIGN KEY (submitted_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: claims claims_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.claims
    ADD CONSTRAINT claims_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: clinical_handovers clinical_handovers_admission_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_admission_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: clinical_handovers clinical_handovers_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: clinical_handovers clinical_handovers_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: clinical_handovers clinical_handovers_from_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_from_staff_id_fkey FOREIGN KEY (from_staff_id) REFERENCES hms.staff(id);


--
-- Name: clinical_handovers clinical_handovers_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: clinical_handovers clinical_handovers_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_handovers
    ADD CONSTRAINT clinical_handovers_to_staff_id_fkey FOREIGN KEY (to_staff_id) REFERENCES hms.staff(id);


--
-- Name: clinical_notes clinical_notes_amended_from_note_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_amended_from_note_id_fkey FOREIGN KEY (amended_from_note_id) REFERENCES hms.clinical_notes(id);


--
-- Name: clinical_notes clinical_notes_author_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_author_staff_id_fkey FOREIGN KEY (author_staff_id) REFERENCES hms.staff(id);


--
-- Name: clinical_notes clinical_notes_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: clinical_notes clinical_notes_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: clinical_notes clinical_notes_signed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.clinical_notes
    ADD CONSTRAINT clinical_notes_signed_by_fkey FOREIGN KEY (signed_by) REFERENCES hms.staff(id);


--
-- Name: conditions conditions_diagnosed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.conditions
    ADD CONSTRAINT conditions_diagnosed_by_fkey FOREIGN KEY (diagnosed_by) REFERENCES hms.staff(id);


--
-- Name: conditions conditions_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.conditions
    ADD CONSTRAINT conditions_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: conditions conditions_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.conditions
    ADD CONSTRAINT conditions_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: consents consents_document_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.consents
    ADD CONSTRAINT consents_document_id_fkey FOREIGN KEY (document_id) REFERENCES hms.documents(id);


--
-- Name: consents consents_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.consents
    ADD CONSTRAINT consents_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: consents consents_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.consents
    ADD CONSTRAINT consents_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: consents consents_witness_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.consents
    ADD CONSTRAINT consents_witness_staff_id_fkey FOREIGN KEY (witness_staff_id) REFERENCES hms.staff(id);


--
-- Name: delivery_records delivery_antenatal_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_antenatal_fkey FOREIGN KEY (antenatal_id) REFERENCES hms.antenatal_records(id);


--
-- Name: delivery_records delivery_assistant_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_assistant_staff_fkey FOREIGN KEY (assistant_staff_id) REFERENCES hms.staff(id);


--
-- Name: delivery_records delivery_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: delivery_records delivery_labor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_labor_fkey FOREIGN KEY (labor_id) REFERENCES hms.labor_records(id);


--
-- Name: delivery_records delivery_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: delivery_records delivery_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.delivery_records
    ADD CONSTRAINT delivery_staff_fkey FOREIGN KEY (delivering_staff_id) REFERENCES hms.staff(id);


--
-- Name: departments departments_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.departments
    ADD CONSTRAINT departments_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: departments departments_parent_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.departments
    ADD CONSTRAINT departments_parent_department_id_fkey FOREIGN KEY (parent_department_id) REFERENCES hms.departments(id);


--
-- Name: discharges discharges_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: discharges discharges_discharged_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_discharged_by_staff_id_fkey FOREIGN KEY (discharged_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: discharges discharges_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: discharges discharges_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.discharges
    ADD CONSTRAINT discharges_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: documents documents_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.documents
    ADD CONSTRAINT documents_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: documents documents_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.documents
    ADD CONSTRAINT documents_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: documents documents_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.documents
    ADD CONSTRAINT documents_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: documents documents_uploaded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.documents
    ADD CONSTRAINT documents_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: emergency_events emergency_events_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.emergency_events
    ADD CONSTRAINT emergency_events_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: emergency_events emergency_events_lead_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.emergency_events
    ADD CONSTRAINT emergency_events_lead_staff_id_fkey FOREIGN KEY (lead_staff_id) REFERENCES hms.staff(id);


--
-- Name: emergency_events emergency_events_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.emergency_events
    ADD CONSTRAINT emergency_events_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: encounter_charges encounter_charges_charge_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT encounter_charges_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES hms.charge_catalog(id);


--
-- Name: encounter_charges encounter_charges_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT encounter_charges_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: encounter_charges encounter_charges_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT encounter_charges_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: encounter_charges encounter_charges_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_charges
    ADD CONSTRAINT encounter_charges_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: encounter_locations encounter_locations_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_locations
    ADD CONSTRAINT encounter_locations_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id) ON DELETE CASCADE;


--
-- Name: encounter_locations encounter_locations_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_locations
    ADD CONSTRAINT encounter_locations_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: encounter_participants encounter_participants_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_participants
    ADD CONSTRAINT encounter_participants_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id) ON DELETE CASCADE;


--
-- Name: encounter_participants encounter_participants_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounter_participants
    ADD CONSTRAINT encounter_participants_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: encounters encounters_appointment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES hms.appointments(id);


--
-- Name: encounters encounters_attending_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_attending_staff_id_fkey FOREIGN KEY (attending_staff_id) REFERENCES hms.staff(id);


--
-- Name: encounters encounters_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: encounters encounters_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: encounters encounters_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: encounters encounters_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: encounters encounters_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.encounters
    ADD CONSTRAINT encounters_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: expense_events expense_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_events
    ADD CONSTRAINT expense_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id);


--
-- Name: expense_events expense_events_expense_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_events
    ADD CONSTRAINT expense_events_expense_tenant_fkey FOREIGN KEY (organization_id, expense_id) REFERENCES hms.expenses(organization_id, id);


--
-- Name: expense_events expense_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_events
    ADD CONSTRAINT expense_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: expense_events expense_events_related_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_events
    ADD CONSTRAINT expense_events_related_tenant_fkey FOREIGN KEY (organization_id, related_expense_id) REFERENCES hms.expenses(organization_id, id);


--
-- Name: expense_number_sequences expense_number_sequences_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expense_number_sequences
    ADD CONSTRAINT expense_number_sequences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: expenses expenses_approved_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_correction_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_correction_tenant_fkey FOREIGN KEY (organization_id, corrected_from_expense_id) REFERENCES hms.expenses(organization_id, id);


--
-- Name: expenses expenses_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_department_facility_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_department_facility_fkey FOREIGN KEY (facility_id, department_id) REFERENCES hms.departments(facility_id, id);


--
-- Name: expenses expenses_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: expenses expenses_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: expenses expenses_facility_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_facility_tenant_fkey FOREIGN KEY (organization_id, facility_id) REFERENCES hms.facilities(organization_id, id);


--
-- Name: expenses expenses_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: expenses expenses_paid_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_rejected_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_rejected_by_fkey FOREIGN KEY (rejected_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_submitted_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES hms.app_users(id);


--
-- Name: expenses expenses_supplier_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES hms.suppliers(id);


--
-- Name: expenses expenses_supplier_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_supplier_tenant_fkey FOREIGN KEY (organization_id, supplier_id) REFERENCES hms.suppliers(organization_id, id);


--
-- Name: expenses expenses_voided_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.expenses
    ADD CONSTRAINT expenses_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES hms.app_users(id);


--
-- Name: external_identifiers external_identifiers_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.external_identifiers
    ADD CONSTRAINT external_identifiers_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: facilities facilities_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.facilities
    ADD CONSTRAINT facilities_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: form_definitions form_definitions_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_definitions
    ADD CONSTRAINT form_definitions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: form_submissions form_submissions_amended_from_submission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_amended_from_submission_id_fkey FOREIGN KEY (amended_from_submission_id) REFERENCES hms.form_submissions(id);


--
-- Name: form_submissions form_submissions_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: form_submissions form_submissions_form_definition_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_form_definition_id_fkey FOREIGN KEY (form_definition_id) REFERENCES hms.form_definitions(id);


--
-- Name: form_submissions form_submissions_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: form_submissions form_submissions_submitted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.form_submissions
    ADD CONSTRAINT form_submissions_submitted_by_user_id_fkey FOREIGN KEY (submitted_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_cylinder_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_cylinder_id_fkey FOREIGN KEY (cylinder_id) REFERENCES hms.gas_cylinders(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_from_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_from_location_id_fkey FOREIGN KEY (from_location_id) REFERENCES hms.locations(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_moved_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_moved_by_staff_id_fkey FOREIGN KEY (moved_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: gas_cylinder_movements gas_cylinder_movements_to_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinder_movements
    ADD CONSTRAINT gas_cylinder_movements_to_location_id_fkey FOREIGN KEY (to_location_id) REFERENCES hms.locations(id);


--
-- Name: gas_cylinders gas_cylinders_current_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinders
    ADD CONSTRAINT gas_cylinders_current_location_id_fkey FOREIGN KEY (current_location_id) REFERENCES hms.locations(id);


--
-- Name: gas_cylinders gas_cylinders_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinders
    ADD CONSTRAINT gas_cylinders_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: gas_cylinders gas_cylinders_gas_type_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_cylinders
    ADD CONSTRAINT gas_cylinders_gas_type_id_fkey FOREIGN KEY (gas_type_id) REFERENCES hms.gas_types(id);


--
-- Name: gas_types gas_types_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.gas_types
    ADD CONSTRAINT gas_types_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: goods_receipt_items goods_receipt_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES hms.inventory_batches(id);


--
-- Name: goods_receipt_items goods_receipt_items_goods_receipt_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_goods_receipt_id_fkey FOREIGN KEY (goods_receipt_id) REFERENCES hms.goods_receipts(id) ON DELETE CASCADE;


--
-- Name: goods_receipt_items goods_receipt_items_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: goods_receipt_items goods_receipt_items_item_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_item_tenant_fkey FOREIGN KEY (organization_id, item_id) REFERENCES hms.inventory_items(organization_id, id);


--
-- Name: goods_receipt_items goods_receipt_items_po_item_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_po_item_tenant_fkey FOREIGN KEY (organization_id, purchase_order_item_id) REFERENCES hms.purchase_order_items(organization_id, id);


--
-- Name: goods_receipt_items goods_receipt_items_receipt_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipt_items
    ADD CONSTRAINT goods_receipt_items_receipt_tenant_fkey FOREIGN KEY (organization_id, goods_receipt_id) REFERENCES hms.goods_receipts(organization_id, id);


--
-- Name: goods_receipts goods_receipts_cancelled_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_cancelled_actor_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: goods_receipts goods_receipts_created_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_created_actor_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: goods_receipts goods_receipts_inventory_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_inventory_location_id_fkey FOREIGN KEY (inventory_location_id) REFERENCES hms.inventory_locations(id);


--
-- Name: goods_receipts goods_receipts_org_po_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_org_po_fkey FOREIGN KEY (organization_id, purchase_order_id) REFERENCES hms.purchase_orders(organization_id, id);


--
-- Name: goods_receipts goods_receipts_org_supplier_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_org_supplier_fkey FOREIGN KEY (organization_id, supplier_id) REFERENCES hms.suppliers(organization_id, id);


--
-- Name: goods_receipts goods_receipts_posted_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_posted_actor_fkey FOREIGN KEY (posted_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: goods_receipts goods_receipts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES hms.purchase_orders(id);


--
-- Name: goods_receipts goods_receipts_received_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_received_by_user_id_fkey FOREIGN KEY (received_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: goods_receipts goods_receipts_supplier_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.goods_receipts
    ADD CONSTRAINT goods_receipts_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES hms.suppliers(id);


--
-- Name: icu_assessments icu_assessments_assessed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_assessments
    ADD CONSTRAINT icu_assessments_assessed_by_fkey FOREIGN KEY (assessed_by) REFERENCES hms.staff(id);


--
-- Name: icu_assessments icu_assessments_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_assessments
    ADD CONSTRAINT icu_assessments_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_assessments icu_assessments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_assessments
    ADD CONSTRAINT icu_assessments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_bed_assignments icu_bed_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_bed_assignments
    ADD CONSTRAINT icu_bed_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES hms.app_users(id);


--
-- Name: icu_bed_assignments icu_bed_assignments_icu_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_bed_assignments
    ADD CONSTRAINT icu_bed_assignments_icu_bed_id_fkey FOREIGN KEY (icu_bed_id) REFERENCES hms.icu_beds(id);


--
-- Name: icu_bed_assignments icu_bed_assignments_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_bed_assignments
    ADD CONSTRAINT icu_bed_assignments_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_bed_assignments icu_bed_assignments_released_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_bed_assignments
    ADD CONSTRAINT icu_bed_assignments_released_by_fkey FOREIGN KEY (released_by) REFERENCES hms.app_users(id);


--
-- Name: icu_beds icu_beds_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_beds
    ADD CONSTRAINT icu_beds_bed_id_fkey FOREIGN KEY (bed_id) REFERENCES hms.beds(id);


--
-- Name: icu_beds icu_beds_icu_unit_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_beds
    ADD CONSTRAINT icu_beds_icu_unit_id_fkey FOREIGN KEY (icu_unit_id) REFERENCES hms.icu_units(id);


--
-- Name: icu_clinical_events icu_clinical_events_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_clinical_events
    ADD CONSTRAINT icu_clinical_events_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_clinical_events icu_clinical_events_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_clinical_events
    ADD CONSTRAINT icu_clinical_events_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_clinical_events icu_clinical_events_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_clinical_events
    ADD CONSTRAINT icu_clinical_events_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_discharge_summaries icu_discharge_summaries_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_discharge_summaries
    ADD CONSTRAINT icu_discharge_summaries_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_discharge_summaries icu_discharge_summaries_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_discharge_summaries
    ADD CONSTRAINT icu_discharge_summaries_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_discharge_summaries icu_discharge_summaries_prepared_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_discharge_summaries
    ADD CONSTRAINT icu_discharge_summaries_prepared_by_fkey FOREIGN KEY (prepared_by) REFERENCES hms.staff(id);


--
-- Name: icu_fluid_records icu_fluid_records_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_fluid_records
    ADD CONSTRAINT icu_fluid_records_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_fluid_records icu_fluid_records_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_fluid_records
    ADD CONSTRAINT icu_fluid_records_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_fluid_records icu_fluid_records_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_fluid_records
    ADD CONSTRAINT icu_fluid_records_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.staff(id);


--
-- Name: icu_handovers icu_handovers_from_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_handovers
    ADD CONSTRAINT icu_handovers_from_staff_id_fkey FOREIGN KEY (from_staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_handovers icu_handovers_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_handovers
    ADD CONSTRAINT icu_handovers_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_handovers icu_handovers_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_handovers
    ADD CONSTRAINT icu_handovers_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_handovers icu_handovers_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_handovers
    ADD CONSTRAINT icu_handovers_to_staff_id_fkey FOREIGN KEY (to_staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_monitoring_records icu_monitoring_records_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_monitoring_records
    ADD CONSTRAINT icu_monitoring_records_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_monitoring_records icu_monitoring_records_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_monitoring_records
    ADD CONSTRAINT icu_monitoring_records_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_monitoring_records icu_monitoring_records_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_monitoring_records
    ADD CONSTRAINT icu_monitoring_records_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.staff(id);


--
-- Name: icu_rounds icu_rounds_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_rounds
    ADD CONSTRAINT icu_rounds_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: icu_rounds icu_rounds_lead_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_rounds
    ADD CONSTRAINT icu_rounds_lead_staff_id_fkey FOREIGN KEY (lead_staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_rounds icu_rounds_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_rounds
    ADD CONSTRAINT icu_rounds_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_stays icu_stays_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: icu_stays icu_stays_admitting_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_admitting_staff_id_fkey FOREIGN KEY (admitting_staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_stays icu_stays_attending_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_attending_staff_id_fkey FOREIGN KEY (attending_staff_id) REFERENCES hms.staff(id);


--
-- Name: icu_stays icu_stays_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: icu_stays icu_stays_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: icu_stays icu_stays_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: icu_stays icu_stays_icu_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_icu_bed_id_fkey FOREIGN KEY (icu_bed_id) REFERENCES hms.icu_beds(id);


--
-- Name: icu_stays icu_stays_icu_unit_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_icu_unit_id_fkey FOREIGN KEY (icu_unit_id) REFERENCES hms.icu_units(id);


--
-- Name: icu_stays icu_stays_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_stays
    ADD CONSTRAINT icu_stays_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: icu_units icu_units_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_units
    ADD CONSTRAINT icu_units_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: icu_units icu_units_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_units
    ADD CONSTRAINT icu_units_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: icu_units icu_units_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.icu_units
    ADD CONSTRAINT icu_units_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: imaging_critical_events imaging_critical_events_imaging_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_critical_events
    ADD CONSTRAINT imaging_critical_events_imaging_report_id_fkey FOREIGN KEY (imaging_report_id) REFERENCES hms.imaging_reports(id);


--
-- Name: imaging_critical_events imaging_critical_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_critical_events
    ADD CONSTRAINT imaging_critical_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: imaging_critical_events imaging_critical_events_recorded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_critical_events
    ADD CONSTRAINT imaging_critical_events_recorded_by_user_id_fkey FOREIGN KEY (recorded_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: imaging_orders imaging_orders_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: imaging_orders imaging_orders_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: imaging_orders imaging_orders_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: imaging_orders imaging_orders_service_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_orders
    ADD CONSTRAINT imaging_orders_service_request_id_fkey FOREIGN KEY (service_request_id) REFERENCES hms.service_requests(id);


--
-- Name: imaging_report_versions imaging_report_versions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: imaging_report_versions imaging_report_versions_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: imaging_report_versions imaging_report_versions_imaging_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_imaging_order_id_fkey FOREIGN KEY (imaging_order_id) REFERENCES hms.imaging_orders(id);


--
-- Name: imaging_report_versions imaging_report_versions_imaging_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_imaging_report_id_fkey FOREIGN KEY (imaging_report_id) REFERENCES hms.imaging_reports(id);


--
-- Name: imaging_report_versions imaging_report_versions_imaging_study_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_imaging_study_id_fkey FOREIGN KEY (imaging_study_id) REFERENCES hms.imaging_studies(id);


--
-- Name: imaging_report_versions imaging_report_versions_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: imaging_report_versions imaging_report_versions_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: imaging_report_versions imaging_report_versions_radiologist_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_report_versions
    ADD CONSTRAINT imaging_report_versions_radiologist_staff_id_fkey FOREIGN KEY (radiologist_staff_id) REFERENCES hms.staff(id);


--
-- Name: imaging_reports imaging_reports_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: imaging_reports imaging_reports_imaging_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_imaging_order_id_fkey FOREIGN KEY (imaging_order_id) REFERENCES hms.imaging_orders(id);


--
-- Name: imaging_reports imaging_reports_imaging_study_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_imaging_study_id_fkey FOREIGN KEY (imaging_study_id) REFERENCES hms.imaging_studies(id);


--
-- Name: imaging_reports imaging_reports_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: imaging_reports imaging_reports_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: imaging_reports imaging_reports_radiologist_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_reports
    ADD CONSTRAINT imaging_reports_radiologist_staff_id_fkey FOREIGN KEY (radiologist_staff_id) REFERENCES hms.staff(id);


--
-- Name: imaging_studies imaging_studies_imaging_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_studies
    ADD CONSTRAINT imaging_studies_imaging_order_id_fkey FOREIGN KEY (imaging_order_id) REFERENCES hms.imaging_orders(id);


--
-- Name: imaging_studies imaging_studies_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_studies
    ADD CONSTRAINT imaging_studies_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: imaging_studies imaging_studies_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.imaging_studies
    ADD CONSTRAINT imaging_studies_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: incidents incidents_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES hms.app_users(id);


--
-- Name: incidents incidents_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: incidents incidents_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: incidents incidents_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: incidents incidents_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: incidents incidents_reported_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.incidents
    ADD CONSTRAINT incidents_reported_by_user_id_fkey FOREIGN KEY (reported_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: insurance_claim_items insurance_claim_item_charge_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_claim_items
    ADD CONSTRAINT insurance_claim_item_charge_org_fk FOREIGN KEY (organization_id, encounter_charge_id) REFERENCES hms.encounter_charges(organization_id, id) ON DELETE RESTRICT;


--
-- Name: insurance_claim_items insurance_claim_item_claim_invoice_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_claim_items
    ADD CONSTRAINT insurance_claim_item_claim_invoice_fk FOREIGN KEY (organization_id, claim_id, invoice_id) REFERENCES hms.claims(organization_id, id, invoice_id) ON DELETE RESTRICT;


--
-- Name: insurance_claim_items insurance_claim_item_invoice_item_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_claim_items
    ADD CONSTRAINT insurance_claim_item_invoice_item_org_fk FOREIGN KEY (organization_id, invoice_id, invoice_item_id) REFERENCES hms.invoice_items(organization_id, invoice_id, id) ON DELETE RESTRICT;


--
-- Name: insurance_claim_items insurance_claim_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_claim_items
    ADD CONSTRAINT insurance_claim_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: insurance_eligibility_checks insurance_eligibility_checks_checked_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_eligibility_checks
    ADD CONSTRAINT insurance_eligibility_checks_checked_by_user_id_fkey FOREIGN KEY (checked_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: insurance_eligibility_checks insurance_eligibility_checks_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_eligibility_checks
    ADD CONSTRAINT insurance_eligibility_checks_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: insurance_eligibility_checks insurance_eligibility_coverage_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_eligibility_checks
    ADD CONSTRAINT insurance_eligibility_coverage_org_fk FOREIGN KEY (organization_id, coverage_id) REFERENCES hms.patient_coverages(organization_id, id) ON DELETE RESTRICT;


--
-- Name: insurance_number_sequences insurance_number_sequences_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.insurance_number_sequences
    ADD CONSTRAINT insurance_number_sequences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: integration_endpoints integration_endpoints_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.integration_endpoints
    ADD CONSTRAINT integration_endpoints_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: integration_messages integration_messages_integration_endpoint_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.integration_messages
    ADD CONSTRAINT integration_messages_integration_endpoint_id_fkey FOREIGN KEY (integration_endpoint_id) REFERENCES hms.integration_endpoints(id);


--
-- Name: inventory_batches inventory_batches_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_batches
    ADD CONSTRAINT inventory_batches_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: inventory_batches inventory_batches_supplier_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_batches
    ADD CONSTRAINT inventory_batches_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES hms.suppliers(id);


--
-- Name: inventory_items inventory_items_medication_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_items
    ADD CONSTRAINT inventory_items_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES hms.medications(id);


--
-- Name: inventory_items inventory_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_items
    ADD CONSTRAINT inventory_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: inventory_locations inventory_locations_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_locations
    ADD CONSTRAINT inventory_locations_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: inventory_locations inventory_locations_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_locations
    ADD CONSTRAINT inventory_locations_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: inventory_locations inventory_locations_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.inventory_locations
    ADD CONSTRAINT inventory_locations_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: invoice_items invoice_items_charge_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT invoice_items_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES hms.charge_catalog(id);


--
-- Name: invoice_items invoice_items_encounter_charge_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT invoice_items_encounter_charge_id_fkey FOREIGN KEY (encounter_charge_id) REFERENCES hms.encounter_charges(id);


--
-- Name: invoice_items invoice_items_invoice_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoice_items
    ADD CONSTRAINT invoice_items_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES hms.invoices(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: invoices invoices_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: invoices invoices_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: invoices invoices_finalized_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_finalized_by_fkey FOREIGN KEY (finalized_by) REFERENCES hms.app_users(id);


--
-- Name: invoices invoices_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: invoices invoices_patient_account_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_patient_account_id_fkey FOREIGN KEY (patient_account_id) REFERENCES hms.patient_accounts(id);


--
-- Name: invoices invoices_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.invoices
    ADD CONSTRAINT invoices_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: lab_order_items lab_order_items_lab_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_order_items
    ADD CONSTRAINT lab_order_items_lab_order_id_fkey FOREIGN KEY (lab_order_id) REFERENCES hms.lab_orders(id);


--
-- Name: lab_order_items lab_order_items_test_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_order_items
    ADD CONSTRAINT lab_order_items_test_id_fkey FOREIGN KEY (test_id) REFERENCES hms.lab_test_catalog(id);


--
-- Name: lab_orders lab_orders_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: lab_orders lab_orders_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: lab_orders lab_orders_service_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_service_request_id_fkey FOREIGN KEY (service_request_id) REFERENCES hms.service_requests(id);


--
-- Name: lab_orders lab_orders_test_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_orders
    ADD CONSTRAINT lab_orders_test_id_fkey FOREIGN KEY (test_id) REFERENCES hms.lab_test_catalog(id);


--
-- Name: lab_result_items lab_result_items_lab_result_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_items
    ADD CONSTRAINT lab_result_items_lab_result_id_fkey FOREIGN KEY (lab_result_id) REFERENCES hms.lab_results(id) ON DELETE CASCADE;


--
-- Name: lab_result_versions lab_result_versions_actor_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_versions
    ADD CONSTRAINT lab_result_versions_actor_staff_id_fkey FOREIGN KEY (actor_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_result_versions lab_result_versions_lab_result_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_result_versions
    ADD CONSTRAINT lab_result_versions_lab_result_id_fkey FOREIGN KEY (lab_result_id) REFERENCES hms.lab_results(id);


--
-- Name: lab_results lab_results_corrected_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_corrected_by_staff_id_fkey FOREIGN KEY (corrected_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_results lab_results_critical_notified_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_critical_notified_by_staff_id_fkey FOREIGN KEY (critical_notified_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_results lab_results_critical_notified_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_critical_notified_to_staff_id_fkey FOREIGN KEY (critical_notified_to_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_results lab_results_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: lab_results lab_results_lab_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_lab_order_id_fkey FOREIGN KEY (lab_order_id) REFERENCES hms.lab_orders(id);


--
-- Name: lab_results lab_results_order_item_order_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_order_item_order_fk FOREIGN KEY (lab_order_item_id, lab_order_id) REFERENCES hms.lab_order_items(id, lab_order_id);


--
-- Name: lab_results lab_results_order_patient_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_order_patient_fk FOREIGN KEY (lab_order_id, patient_id) REFERENCES hms.lab_orders(id, patient_id);


--
-- Name: lab_results lab_results_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: lab_results lab_results_performed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_performed_by_staff_id_fkey FOREIGN KEY (performed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_results lab_results_specimen_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_specimen_id_fkey FOREIGN KEY (specimen_id) REFERENCES hms.specimens(id);


--
-- Name: lab_results lab_results_specimen_order_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_specimen_order_fk FOREIGN KEY (specimen_id, lab_order_id) REFERENCES hms.specimens(id, lab_order_id);


--
-- Name: lab_results lab_results_verified_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_results
    ADD CONSTRAINT lab_results_verified_by_staff_id_fkey FOREIGN KEY (verified_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: lab_test_catalog lab_test_catalog_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.lab_test_catalog
    ADD CONSTRAINT lab_test_catalog_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: labor_records labor_antenatal_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_antenatal_fkey FOREIGN KEY (antenatal_id) REFERENCES hms.antenatal_records(id);


--
-- Name: labor_records labor_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: labor_records labor_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: labor_records labor_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.labor_records
    ADD CONSTRAINT labor_staff_fkey FOREIGN KEY (attending_staff_id) REFERENCES hms.staff(id);


--
-- Name: leave_requests leave_requests_approved_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.leave_requests
    ADD CONSTRAINT leave_requests_approved_by_staff_id_fkey FOREIGN KEY (approved_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: leave_requests leave_requests_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.leave_requests
    ADD CONSTRAINT leave_requests_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: locations locations_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.locations
    ADD CONSTRAINT locations_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: locations locations_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.locations
    ADD CONSTRAINT locations_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: locations locations_parent_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.locations
    ADD CONSTRAINT locations_parent_location_id_fkey FOREIGN KEY (parent_location_id) REFERENCES hms.locations(id);


--
-- Name: login_events login_events_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.login_events
    ADD CONSTRAINT login_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES hms.app_users(id);


--
-- Name: medication_administration_revisions medication_administration_rev_medication_administration_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administration_revisions
    ADD CONSTRAINT medication_administration_rev_medication_administration_id_fkey FOREIGN KEY (medication_administration_id) REFERENCES hms.medication_administrations(id);


--
-- Name: medication_administration_revisions medication_administration_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administration_revisions
    ADD CONSTRAINT medication_administration_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: medication_administration_revisions medication_administration_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administration_revisions
    ADD CONSTRAINT medication_administration_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: medication_administrations medication_administrations_administered_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_administered_by_staff_id_fkey FOREIGN KEY (administered_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: medication_administrations medication_administrations_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: medication_administrations medication_administrations_medication_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES hms.medications(id);


--
-- Name: medication_administrations medication_administrations_medication_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_medication_request_id_fkey FOREIGN KEY (medication_request_id) REFERENCES hms.medication_requests(id);


--
-- Name: medication_administrations medication_administrations_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_administrations
    ADD CONSTRAINT medication_administrations_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: medication_dispenses medication_dispenses_dispensed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_dispensed_by_staff_id_fkey FOREIGN KEY (dispensed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: medication_dispenses medication_dispenses_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: medication_dispenses medication_dispenses_medication_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES hms.medications(id);


--
-- Name: medication_dispenses medication_dispenses_medication_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_medication_request_id_fkey FOREIGN KEY (medication_request_id) REFERENCES hms.medication_requests(id);


--
-- Name: medication_dispenses medication_dispenses_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_dispenses
    ADD CONSTRAINT medication_dispenses_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: medication_requests medication_requests_discontinued_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_discontinued_by_staff_id_fkey FOREIGN KEY (discontinued_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: medication_requests medication_requests_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: medication_requests medication_requests_medication_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES hms.medications(id);


--
-- Name: medication_requests medication_requests_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: medication_requests medication_requests_requested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medication_requests
    ADD CONSTRAINT medication_requests_requested_by_staff_id_fkey FOREIGN KEY (requested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: medications medications_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.medications
    ADD CONSTRAINT medications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: newborn_records newborn_attending_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_attending_staff_fkey FOREIGN KEY (attending_staff_id) REFERENCES hms.staff(id);


--
-- Name: newborn_records newborn_delivery_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_delivery_fkey FOREIGN KEY (delivery_id) REFERENCES hms.delivery_records(id);


--
-- Name: newborn_records newborn_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: newborn_records newborn_labor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_labor_fkey FOREIGN KEY (labor_id) REFERENCES hms.labor_records(id);


--
-- Name: newborn_records newborn_location_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_location_fkey FOREIGN KEY (newborn_location_id) REFERENCES hms.locations(id);


--
-- Name: newborn_records newborn_mother_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_mother_patient_fkey FOREIGN KEY (mother_patient_id) REFERENCES hms.patients(id);


--
-- Name: newborn_records newborn_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_patient_fkey FOREIGN KEY (newborn_patient_id) REFERENCES hms.patients(id);


--
-- Name: newborn_records newborn_pediatric_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.newborn_records
    ADD CONSTRAINT newborn_pediatric_staff_fkey FOREIGN KEY (pediatric_staff_id) REFERENCES hms.staff(id);


--
-- Name: notifications notifications_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: notifications notifications_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: notifications notifications_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: notifications notifications_recipient_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_recipient_department_id_fkey FOREIGN KEY (recipient_department_id) REFERENCES hms.departments(id);


--
-- Name: notifications notifications_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.notifications
    ADD CONSTRAINT notifications_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES hms.app_users(id);


--
-- Name: number_sequences number_sequences_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.number_sequences
    ADD CONSTRAINT number_sequences_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: number_sequences number_sequences_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.number_sequences
    ADD CONSTRAINT number_sequences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_assessment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessment_revisions
    ADD CONSTRAINT nursing_assessment_revisions_assessment_id_fkey FOREIGN KEY (assessment_id) REFERENCES hms.nursing_assessments(id);


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessment_revisions
    ADD CONSTRAINT nursing_assessment_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_assessment_revisions nursing_assessment_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessment_revisions
    ADD CONSTRAINT nursing_assessment_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_assessments nursing_assessments_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: nursing_assessments nursing_assessments_assessed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_assessed_by_staff_id_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_assessments nursing_assessments_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: nursing_assessments nursing_assessments_finalized_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_finalized_staff_fkey FOREIGN KEY (finalized_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_assessments nursing_assessments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_assessments
    ADD CONSTRAINT nursing_assessments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_recorded_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_recorded_by_staff_id_fkey FOREIGN KEY (recorded_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_fluid_entries nursing_fluid_entries_recorded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entries
    ADD CONSTRAINT nursing_fluid_entries_recorded_by_user_id_fkey FOREIGN KEY (recorded_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entry_revisions
    ADD CONSTRAINT nursing_fluid_entry_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entry_revisions
    ADD CONSTRAINT nursing_fluid_entry_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_fluid_entry_revisions nursing_fluid_entry_revisions_entry_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_fluid_entry_revisions
    ADD CONSTRAINT nursing_fluid_entry_revisions_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES hms.nursing_fluid_entries(id);


--
-- Name: nursing_observation_revisions nursing_observation_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_observation_revisions
    ADD CONSTRAINT nursing_observation_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_observation_revisions nursing_observation_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_observation_revisions
    ADD CONSTRAINT nursing_observation_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_observation_revisions nursing_observation_revisions_observation_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_observation_revisions
    ADD CONSTRAINT nursing_observation_revisions_observation_id_fkey FOREIGN KEY (observation_id) REFERENCES hms.observations(id);


--
-- Name: nursing_task_events nursing_task_events_actor_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_actor_staff_id_fkey FOREIGN KEY (actor_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_task_events nursing_task_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_task_events nursing_task_events_next_assignee_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_next_assignee_staff_id_fkey FOREIGN KEY (next_assignee_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_task_events nursing_task_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: nursing_task_events nursing_task_events_previous_assignee_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_previous_assignee_staff_id_fkey FOREIGN KEY (previous_assignee_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_task_events nursing_task_events_task_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_task_events
    ADD CONSTRAINT nursing_task_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES hms.nursing_tasks(id);


--
-- Name: nursing_tasks nursing_tasks_admission_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_admission_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: nursing_tasks nursing_tasks_assigned_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_assigned_to_staff_id_fkey FOREIGN KEY (assigned_to_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_tasks nursing_tasks_created_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_created_by_staff_id_fkey FOREIGN KEY (created_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_tasks nursing_tasks_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: nursing_tasks nursing_tasks_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_tasks
    ADD CONSTRAINT nursing_tasks_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: nursing_wound_records nursing_wound_records_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: nursing_wound_records nursing_wound_records_assessed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_assessed_by_staff_id_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_wound_records nursing_wound_records_assessed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_assessed_by_user_id_fkey FOREIGN KEY (assessed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_wound_records nursing_wound_records_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: nursing_wound_records nursing_wound_records_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: nursing_wound_records nursing_wound_records_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_records
    ADD CONSTRAINT nursing_wound_records_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: nursing_wound_revisions nursing_wound_revisions_changed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_revisions
    ADD CONSTRAINT nursing_wound_revisions_changed_by_staff_id_fkey FOREIGN KEY (changed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: nursing_wound_revisions nursing_wound_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_revisions
    ADD CONSTRAINT nursing_wound_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: nursing_wound_revisions nursing_wound_revisions_wound_record_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.nursing_wound_revisions
    ADD CONSTRAINT nursing_wound_revisions_wound_record_id_fkey FOREIGN KEY (wound_record_id) REFERENCES hms.nursing_wound_records(id);


--
-- Name: observations observations_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.observations
    ADD CONSTRAINT observations_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: observations observations_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.observations
    ADD CONSTRAINT observations_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: observations observations_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.observations
    ADD CONSTRAINT observations_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.staff(id);


--
-- Name: observations observations_requested_service_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.observations
    ADD CONSTRAINT observations_requested_service_id_fkey FOREIGN KEY (requested_service_id) REFERENCES hms.service_requests(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_anesthetist_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_anesthetist_fkey FOREIGN KEY (anesthetist_staff_id) REFERENCES hms.staff(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_circulating_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_circulating_fkey FOREIGN KEY (circulating_nurse_staff_id) REFERENCES hms.staff(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_department_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_department_fkey FOREIGN KEY (operating_department_id) REFERENCES hms.departments(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_facility_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_facility_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_location_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_location_fkey FOREIGN KEY (theatre_location_id) REFERENCES hms.locations(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_request_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_request_fkey FOREIGN KEY (surgery_request_id) REFERENCES hms.service_requests(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_scrub_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_scrub_fkey FOREIGN KEY (scrub_nurse_staff_id) REFERENCES hms.staff(id);


--
-- Name: operating_theatre_sessions operating_theatre_sessions_surgeon_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.operating_theatre_sessions
    ADD CONSTRAINT operating_theatre_sessions_surgeon_fkey FOREIGN KEY (lead_surgeon_staff_id) REFERENCES hms.staff(id);


--
-- Name: organizations organizations_parent_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.organizations
    ADD CONSTRAINT organizations_parent_organization_id_fkey FOREIGN KEY (parent_organization_id) REFERENCES hms.organizations(id);


--
-- Name: patient_accounts patient_accounts_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_accounts
    ADD CONSTRAINT patient_accounts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: patient_accounts patient_accounts_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_accounts
    ADD CONSTRAINT patient_accounts_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: patient_addresses patient_addresses_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_addresses
    ADD CONSTRAINT patient_addresses_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_contacts patient_contacts_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_contacts
    ADD CONSTRAINT patient_contacts_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_coverages patient_coverages_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: patient_coverages patient_coverages_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: patient_coverages patient_coverages_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: patient_coverages patient_coverages_patient_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_patient_org_fk FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) ON DELETE RESTRICT;


--
-- Name: patient_coverages patient_coverages_payer_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES hms.payers(id);


--
-- Name: patient_coverages patient_coverages_payer_org_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_payer_org_fk FOREIGN KEY (organization_id, payer_id) REFERENCES hms.payers(organization_id, id) ON DELETE RESTRICT;


--
-- Name: patient_coverages patient_coverages_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_coverages
    ADD CONSTRAINT patient_coverages_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: patient_flags patient_flags_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_flags
    ADD CONSTRAINT patient_flags_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: patient_flags patient_flags_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_flags
    ADD CONSTRAINT patient_flags_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_identifiers patient_identifiers_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_identifiers
    ADD CONSTRAINT patient_identifiers_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_preferences patient_preferences_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_preferences
    ADD CONSTRAINT patient_preferences_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_related_people patient_related_people_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_related_people
    ADD CONSTRAINT patient_related_people_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_report_actions patient_report_actions_performed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_report_actions
    ADD CONSTRAINT patient_report_actions_performed_by_user_id_fkey FOREIGN KEY (performed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: patient_report_actions patient_report_actions_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_report_actions
    ADD CONSTRAINT patient_report_actions_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.patient_reports(id) ON DELETE CASCADE;


--
-- Name: patient_reports patient_reports_assigned_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_assigned_department_id_fkey FOREIGN KEY (assigned_department_id) REFERENCES hms.departments(id);


--
-- Name: patient_reports patient_reports_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES hms.app_users(id);


--
-- Name: patient_reports patient_reports_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: patient_reports patient_reports_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: patient_reports patient_reports_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: patient_reports patient_reports_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_reports
    ADD CONSTRAINT patient_reports_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: patient_transfers patient_transfers_accepted_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_accepted_by_staff_id_fkey FOREIGN KEY (accepted_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: patient_transfers patient_transfers_admission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES hms.admissions(id);


--
-- Name: patient_transfers patient_transfers_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: patient_transfers patient_transfers_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: patient_transfers patient_transfers_from_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_from_bed_id_fkey FOREIGN KEY (from_bed_id) REFERENCES hms.beds(id);


--
-- Name: patient_transfers patient_transfers_from_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_from_department_id_fkey FOREIGN KEY (from_department_id) REFERENCES hms.departments(id);


--
-- Name: patient_transfers patient_transfers_from_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_from_facility_id_fkey FOREIGN KEY (from_facility_id) REFERENCES hms.facilities(id);


--
-- Name: patient_transfers patient_transfers_from_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_from_location_id_fkey FOREIGN KEY (from_location_id) REFERENCES hms.locations(id);


--
-- Name: patient_transfers patient_transfers_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: patient_transfers patient_transfers_requested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_requested_by_staff_id_fkey FOREIGN KEY (requested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: patient_transfers patient_transfers_to_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_to_bed_id_fkey FOREIGN KEY (to_bed_id) REFERENCES hms.beds(id);


--
-- Name: patient_transfers patient_transfers_to_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_to_department_id_fkey FOREIGN KEY (to_department_id) REFERENCES hms.departments(id);


--
-- Name: patient_transfers patient_transfers_to_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_to_facility_id_fkey FOREIGN KEY (to_facility_id) REFERENCES hms.facilities(id);


--
-- Name: patient_transfers patient_transfers_to_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_transfers
    ADD CONSTRAINT patient_transfers_to_location_id_fkey FOREIGN KEY (to_location_id) REFERENCES hms.locations(id);


--
-- Name: patient_user_links patient_user_links_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_user_links
    ADD CONSTRAINT patient_user_links_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: patient_user_links patient_user_links_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_user_links
    ADD CONSTRAINT patient_user_links_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id) ON DELETE CASCADE;


--
-- Name: patient_user_links patient_user_links_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patient_user_links
    ADD CONSTRAINT patient_user_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES hms.app_users(id) ON DELETE CASCADE;


--
-- Name: patients patients_merged_into_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patients
    ADD CONSTRAINT patients_merged_into_patient_id_fkey FOREIGN KEY (merged_into_patient_id) REFERENCES hms.patients(id);


--
-- Name: patients patients_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.patients
    ADD CONSTRAINT patients_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: payers payers_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payers
    ADD CONSTRAINT payers_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: payers payers_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payers
    ADD CONSTRAINT payers_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: payers payers_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payers
    ADD CONSTRAINT payers_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: payment_allocations payment_allocations_invoice_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT payment_allocations_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES hms.invoices(id);


--
-- Name: payment_allocations payment_allocations_payment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payment_allocations
    ADD CONSTRAINT payment_allocations_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES hms.payments(id) ON DELETE CASCADE;


--
-- Name: payments payments_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: payments payments_invoice_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES hms.invoices(id);


--
-- Name: payments payments_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: payments payments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: payments payments_received_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.payments
    ADD CONSTRAINT payments_received_by_user_id_fkey FOREIGN KEY (received_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: postpartum_records postpartum_antenatal_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_antenatal_fkey FOREIGN KEY (antenatal_id) REFERENCES hms.antenatal_records(id);


--
-- Name: postpartum_records postpartum_delivery_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_delivery_fkey FOREIGN KEY (delivery_id) REFERENCES hms.delivery_records(id);


--
-- Name: postpartum_records postpartum_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: postpartum_records postpartum_labor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_labor_fkey FOREIGN KEY (labor_id) REFERENCES hms.labor_records(id);


--
-- Name: postpartum_records postpartum_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: postpartum_records postpartum_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.postpartum_records
    ADD CONSTRAINT postpartum_staff_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: price_list_items price_list_items_charge_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT price_list_items_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES hms.charge_catalog(id);


--
-- Name: price_list_items price_list_items_price_list_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_list_items
    ADD CONSTRAINT price_list_items_price_list_id_fkey FOREIGN KEY (price_list_id) REFERENCES hms.price_lists(id) ON DELETE CASCADE;


--
-- Name: price_lists price_lists_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.price_lists
    ADD CONSTRAINT price_lists_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: procedures procedures_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: procedures procedures_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: procedures procedures_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: procedures procedures_performer_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_performer_staff_id_fkey FOREIGN KEY (performer_staff_id) REFERENCES hms.staff(id);


--
-- Name: procedures procedures_service_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procedures
    ADD CONSTRAINT procedures_service_request_id_fkey FOREIGN KEY (service_request_id) REFERENCES hms.service_requests(id);


--
-- Name: procurement_document_counters procurement_document_counters_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.procurement_document_counters
    ADD CONSTRAINT procurement_document_counters_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: provider_schedules provider_schedules_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.provider_schedules
    ADD CONSTRAINT provider_schedules_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: provider_schedules provider_schedules_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.provider_schedules
    ADD CONSTRAINT provider_schedules_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: provider_schedules provider_schedules_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.provider_schedules
    ADD CONSTRAINT provider_schedules_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: public_report_actions public_report_actions_assigned_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_actions public_report_actions_investigation_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_investigation_id_fkey FOREIGN KEY (investigation_id) REFERENCES hms.public_report_investigations(id);


--
-- Name: public_report_actions public_report_actions_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_actions public_report_actions_responsible_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_responsible_department_id_fkey FOREIGN KEY (responsible_department_id) REFERENCES hms.departments(id);


--
-- Name: public_report_actions public_report_actions_responsible_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_responsible_staff_id_fkey FOREIGN KEY (responsible_staff_id) REFERENCES hms.staff(id);


--
-- Name: public_report_actions public_report_actions_verified_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_actions
    ADD CONSTRAINT public_report_actions_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_assignments public_report_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_assignments
    ADD CONSTRAINT public_report_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_assignments public_report_assignments_assigned_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_assignments
    ADD CONSTRAINT public_report_assignments_assigned_department_id_fkey FOREIGN KEY (assigned_department_id) REFERENCES hms.departments(id);


--
-- Name: public_report_assignments public_report_assignments_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_assignments
    ADD CONSTRAINT public_report_assignments_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES hms.staff(id);


--
-- Name: public_report_assignments public_report_assignments_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_assignments
    ADD CONSTRAINT public_report_assignments_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_attachments public_report_attachments_document_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_attachments
    ADD CONSTRAINT public_report_attachments_document_id_fkey FOREIGN KEY (document_id) REFERENCES hms.documents(id);


--
-- Name: public_report_attachments public_report_attachments_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_attachments
    ADD CONSTRAINT public_report_attachments_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_attachments public_report_attachments_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_attachments
    ADD CONSTRAINT public_report_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_categories public_report_categories_default_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_categories
    ADD CONSTRAINT public_report_categories_default_department_id_fkey FOREIGN KEY (default_department_id) REFERENCES hms.departments(id);


--
-- Name: public_report_categories public_report_categories_parent_category_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_categories
    ADD CONSTRAINT public_report_categories_parent_category_id_fkey FOREIGN KEY (parent_category_id) REFERENCES hms.public_report_categories(id);


--
-- Name: public_report_communications public_report_communications_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_communications
    ADD CONSTRAINT public_report_communications_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_communications public_report_communications_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_communications
    ADD CONSTRAINT public_report_communications_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES hms.app_users(id);


--
-- Name: public_report_followups public_report_followups_conducted_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_followups
    ADD CONSTRAINT public_report_followups_conducted_by_fkey FOREIGN KEY (conducted_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_followups public_report_followups_new_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_followups
    ADD CONSTRAINT public_report_followups_new_report_id_fkey FOREIGN KEY (new_report_id) REFERENCES hms.public_reports(id);


--
-- Name: public_report_followups public_report_followups_recurring_issue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_followups
    ADD CONSTRAINT public_report_followups_recurring_issue_id_fkey FOREIGN KEY (recurring_issue_id) REFERENCES hms.recurring_issue_cases(id) ON DELETE CASCADE;


--
-- Name: public_report_followups public_report_followups_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_followups
    ADD CONSTRAINT public_report_followups_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_investigations public_report_investigations_lead_investigator_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_investigations
    ADD CONSTRAINT public_report_investigations_lead_investigator_id_fkey FOREIGN KEY (lead_investigator_id) REFERENCES hms.staff(id);


--
-- Name: public_report_investigations public_report_investigations_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_investigations
    ADD CONSTRAINT public_report_investigations_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_parties public_report_parties_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_parties
    ADD CONSTRAINT public_report_parties_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: public_report_parties public_report_parties_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_parties
    ADD CONSTRAINT public_report_parties_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: public_report_parties public_report_parties_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_parties
    ADD CONSTRAINT public_report_parties_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_parties public_report_parties_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_parties
    ADD CONSTRAINT public_report_parties_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: public_report_relationships public_report_relationships_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_relationships
    ADD CONSTRAINT public_report_relationships_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_relationships public_report_relationships_related_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_relationships
    ADD CONSTRAINT public_report_relationships_related_report_id_fkey FOREIGN KEY (related_report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_relationships public_report_relationships_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_relationships
    ADD CONSTRAINT public_report_relationships_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_reviews public_report_reviews_recurring_issue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_reviews
    ADD CONSTRAINT public_report_reviews_recurring_issue_id_fkey FOREIGN KEY (recurring_issue_id) REFERENCES hms.recurring_issue_cases(id) ON DELETE CASCADE;


--
-- Name: public_report_reviews public_report_reviews_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_reviews
    ADD CONSTRAINT public_report_reviews_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_reviews public_report_reviews_reviewer_role_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_reviews
    ADD CONSTRAINT public_report_reviews_reviewer_role_id_fkey FOREIGN KEY (reviewer_role_id) REFERENCES hms.roles(id);


--
-- Name: public_report_reviews public_report_reviews_reviewer_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_reviews
    ADD CONSTRAINT public_report_reviews_reviewer_user_id_fkey FOREIGN KEY (reviewer_user_id) REFERENCES hms.app_users(id);


--
-- Name: public_report_status_history public_report_status_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_status_history
    ADD CONSTRAINT public_report_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES hms.app_users(id);


--
-- Name: public_report_status_history public_report_status_history_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_status_history
    ADD CONSTRAINT public_report_status_history_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_tag_links public_report_tag_links_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tag_links
    ADD CONSTRAINT public_report_tag_links_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: public_report_tag_links public_report_tag_links_tag_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_report_tag_links
    ADD CONSTRAINT public_report_tag_links_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES hms.public_report_tags(id) ON DELETE CASCADE;


--
-- Name: public_reports public_reports_assigned_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_assigned_department_id_fkey FOREIGN KEY (assigned_department_id) REFERENCES hms.departments(id);


--
-- Name: public_reports public_reports_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES hms.staff(id);


--
-- Name: public_reports public_reports_category_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_category_id_fkey FOREIGN KEY (category_id) REFERENCES hms.public_report_categories(id);


--
-- Name: public_reports public_reports_closed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES hms.app_users(id);


--
-- Name: public_reports public_reports_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: public_reports public_reports_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: public_reports public_reports_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: public_reports public_reports_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: public_reports public_reports_management_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_management_reviewed_by_fkey FOREIGN KEY (management_reviewed_by) REFERENCES hms.app_users(id);


--
-- Name: public_reports public_reports_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: public_reports public_reports_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: public_reports public_reports_source_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.public_reports
    ADD CONSTRAINT public_reports_source_id_fkey FOREIGN KEY (source_id) REFERENCES hms.public_report_sources(id);


--
-- Name: purchase_order_items purchase_order_items_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_order_items
    ADD CONSTRAINT purchase_order_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: purchase_order_items purchase_order_items_org_item_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_order_items
    ADD CONSTRAINT purchase_order_items_org_item_fkey FOREIGN KEY (organization_id, item_id) REFERENCES hms.inventory_items(organization_id, id);


--
-- Name: purchase_order_items purchase_order_items_org_order_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_order_items
    ADD CONSTRAINT purchase_order_items_org_order_fkey FOREIGN KEY (organization_id, purchase_order_id) REFERENCES hms.purchase_orders(organization_id, id);


--
-- Name: purchase_order_items purchase_order_items_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_order_items
    ADD CONSTRAINT purchase_order_items_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES hms.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: purchase_orders purchase_orders_approved_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES hms.app_users(id);


--
-- Name: purchase_orders purchase_orders_cancelled_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_cancelled_actor_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: purchase_orders purchase_orders_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id);


--
-- Name: purchase_orders purchase_orders_department_facility_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_department_facility_fkey FOREIGN KEY (facility_id, department_id) REFERENCES hms.departments(facility_id, id);


--
-- Name: purchase_orders purchase_orders_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: purchase_orders purchase_orders_facility_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_facility_tenant_fkey FOREIGN KEY (organization_id, facility_id) REFERENCES hms.facilities(organization_id, id);


--
-- Name: purchase_orders purchase_orders_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: purchase_orders purchase_orders_rejected_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_rejected_actor_fkey FOREIGN KEY (rejected_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: purchase_orders purchase_orders_submitted_actor_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_submitted_actor_fkey FOREIGN KEY (submitted_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: purchase_orders purchase_orders_supplier_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES hms.suppliers(id);


--
-- Name: purchase_orders purchase_orders_supplier_tenant_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_tenant_fkey FOREIGN KEY (organization_id, supplier_id) REFERENCES hms.suppliers(organization_id, id);


--
-- Name: queue_entries queue_entries_appointment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queue_entries
    ADD CONSTRAINT queue_entries_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES hms.appointments(id);


--
-- Name: queue_entries queue_entries_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queue_entries
    ADD CONSTRAINT queue_entries_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: queue_entries queue_entries_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queue_entries
    ADD CONSTRAINT queue_entries_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: queue_entries queue_entries_queue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queue_entries
    ADD CONSTRAINT queue_entries_queue_id_fkey FOREIGN KEY (queue_id) REFERENCES hms.queues(id);


--
-- Name: queues queues_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queues
    ADD CONSTRAINT queues_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: queues queues_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queues
    ADD CONSTRAINT queues_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: queues queues_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.queues
    ADD CONSTRAINT queues_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: recurring_issue_actions recurring_issue_actions_recurring_issue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_actions
    ADD CONSTRAINT recurring_issue_actions_recurring_issue_id_fkey FOREIGN KEY (recurring_issue_id) REFERENCES hms.recurring_issue_cases(id) ON DELETE CASCADE;


--
-- Name: recurring_issue_actions recurring_issue_actions_responsible_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_actions
    ADD CONSTRAINT recurring_issue_actions_responsible_department_id_fkey FOREIGN KEY (responsible_department_id) REFERENCES hms.departments(id);


--
-- Name: recurring_issue_actions recurring_issue_actions_responsible_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_actions
    ADD CONSTRAINT recurring_issue_actions_responsible_staff_id_fkey FOREIGN KEY (responsible_staff_id) REFERENCES hms.staff(id);


--
-- Name: recurring_issue_actions recurring_issue_actions_verified_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_actions
    ADD CONSTRAINT recurring_issue_actions_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES hms.app_users(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_category_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_category_id_fkey FOREIGN KEY (category_id) REFERENCES hms.public_report_categories(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_detected_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_detected_by_fkey FOREIGN KEY (detected_by) REFERENCES hms.app_users(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_owner_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_owner_department_id_fkey FOREIGN KEY (owner_department_id) REFERENCES hms.departments(id);


--
-- Name: recurring_issue_cases recurring_issue_cases_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_cases
    ADD CONSTRAINT recurring_issue_cases_owner_staff_id_fkey FOREIGN KEY (owner_staff_id) REFERENCES hms.staff(id);


--
-- Name: recurring_issue_reports recurring_issue_reports_added_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_reports
    ADD CONSTRAINT recurring_issue_reports_added_by_fkey FOREIGN KEY (added_by) REFERENCES hms.app_users(id);


--
-- Name: recurring_issue_reports recurring_issue_reports_recurring_issue_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_reports
    ADD CONSTRAINT recurring_issue_reports_recurring_issue_id_fkey FOREIGN KEY (recurring_issue_id) REFERENCES hms.recurring_issue_cases(id) ON DELETE CASCADE;


--
-- Name: recurring_issue_reports recurring_issue_reports_report_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.recurring_issue_reports
    ADD CONSTRAINT recurring_issue_reports_report_id_fkey FOREIGN KEY (report_id) REFERENCES hms.public_reports(id) ON DELETE CASCADE;


--
-- Name: reference_codes reference_codes_parent_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reference_codes
    ADD CONSTRAINT reference_codes_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES hms.reference_codes(id);


--
-- Name: referrals referrals_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: referrals referrals_from_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_from_department_id_fkey FOREIGN KEY (from_department_id) REFERENCES hms.departments(id);


--
-- Name: referrals referrals_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: referrals referrals_referred_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_referred_by_staff_id_fkey FOREIGN KEY (referred_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: referrals referrals_service_request_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_service_request_id_fkey FOREIGN KEY (service_request_id) REFERENCES hms.service_requests(id);


--
-- Name: referrals referrals_to_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.referrals
    ADD CONSTRAINT referrals_to_department_id_fkey FOREIGN KEY (to_department_id) REFERENCES hms.departments(id);


--
-- Name: refunds refunds_approved_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES hms.app_users(id);


--
-- Name: refunds refunds_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: refunds refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES hms.payments(id);


--
-- Name: refunds refunds_processed_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES hms.app_users(id);


--
-- Name: refunds refunds_requested_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.refunds
    ADD CONSTRAINT refunds_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES hms.app_users(id);


--
-- Name: report_definitions report_definitions_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_definitions
    ADD CONSTRAINT report_definitions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: report_runs report_runs_report_definition_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_runs
    ADD CONSTRAINT report_runs_report_definition_id_fkey FOREIGN KEY (report_definition_id) REFERENCES hms.report_definitions(id);


--
-- Name: report_runs report_runs_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.report_runs
    ADD CONSTRAINT report_runs_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: reporting_authorities reporting_authorities_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.reporting_authorities
    ADD CONSTRAINT reporting_authorities_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: role_permissions role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES hms.permissions(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES hms.roles(id) ON DELETE CASCADE;


--
-- Name: roles roles_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.roles
    ADD CONSTRAINT roles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: rooms rooms_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.rooms
    ADD CONSTRAINT rooms_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: rooms rooms_ward_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.rooms
    ADD CONSTRAINT rooms_ward_id_fkey FOREIGN KEY (ward_id) REFERENCES hms.wards(id);


--
-- Name: service_requests service_requests_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: service_requests service_requests_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: service_requests service_requests_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: service_requests service_requests_performer_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_performer_department_id_fkey FOREIGN KEY (performer_department_id) REFERENCES hms.departments(id);


--
-- Name: service_requests service_requests_performer_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_performer_staff_id_fkey FOREIGN KEY (performer_staff_id) REFERENCES hms.staff(id);


--
-- Name: service_requests service_requests_requested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_requested_by_staff_id_fkey FOREIGN KEY (requested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: service_requests service_requests_requested_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.service_requests
    ADD CONSTRAINT service_requests_requested_department_id_fkey FOREIGN KEY (requested_department_id) REFERENCES hms.departments(id);


--
-- Name: specimens specimens_collected_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_collected_by_staff_id_fkey FOREIGN KEY (collected_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: specimens specimens_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: specimens specimens_lab_order_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_lab_order_id_fkey FOREIGN KEY (lab_order_id) REFERENCES hms.lab_orders(id);


--
-- Name: specimens specimens_order_patient_fk; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_order_patient_fk FOREIGN KEY (lab_order_id, patient_id) REFERENCES hms.lab_orders(id, patient_id);


--
-- Name: specimens specimens_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: specimens specimens_processed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_processed_by_staff_id_fkey FOREIGN KEY (processed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: specimens specimens_processing_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_processing_by_staff_id_fkey FOREIGN KEY (processing_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: specimens specimens_received_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_received_by_staff_id_fkey FOREIGN KEY (received_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: specimens specimens_rejected_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.specimens
    ADD CONSTRAINT specimens_rejected_by_staff_id_fkey FOREIGN KEY (rejected_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: staff_department_assignments staff_department_assignments_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_department_assignments
    ADD CONSTRAINT staff_department_assignments_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: staff_department_assignments staff_department_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_department_assignments
    ADD CONSTRAINT staff_department_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: staff staff_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff
    ADD CONSTRAINT staff_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: staff_shifts staff_shifts_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_shifts
    ADD CONSTRAINT staff_shifts_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: staff_shifts staff_shifts_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_shifts
    ADD CONSTRAINT staff_shifts_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- Name: staff_shifts staff_shifts_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff_shifts
    ADD CONSTRAINT staff_shifts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: staff staff_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.staff
    ADD CONSTRAINT staff_user_id_fkey FOREIGN KEY (user_id) REFERENCES hms.app_users(id);


--
-- Name: stock_balances stock_balances_batch_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_balances
    ADD CONSTRAINT stock_balances_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES hms.inventory_batches(id);


--
-- Name: stock_balances stock_balances_inventory_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_balances
    ADD CONSTRAINT stock_balances_inventory_location_id_fkey FOREIGN KEY (inventory_location_id) REFERENCES hms.inventory_locations(id);


--
-- Name: stock_balances stock_balances_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_balances
    ADD CONSTRAINT stock_balances_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: stock_requisition_items stock_requisition_items_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisition_items
    ADD CONSTRAINT stock_requisition_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: stock_requisition_items stock_requisition_items_requisition_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisition_items
    ADD CONSTRAINT stock_requisition_items_requisition_id_fkey FOREIGN KEY (requisition_id) REFERENCES hms.stock_requisitions(id) ON DELETE CASCADE;


--
-- Name: stock_requisitions stock_requisitions_approved_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisitions
    ADD CONSTRAINT stock_requisitions_approved_by_staff_id_fkey FOREIGN KEY (approved_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: stock_requisitions stock_requisitions_from_inventory_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisitions
    ADD CONSTRAINT stock_requisitions_from_inventory_location_id_fkey FOREIGN KEY (from_inventory_location_id) REFERENCES hms.inventory_locations(id);


--
-- Name: stock_requisitions stock_requisitions_requested_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisitions
    ADD CONSTRAINT stock_requisitions_requested_by_staff_id_fkey FOREIGN KEY (requested_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: stock_requisitions stock_requisitions_requesting_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_requisitions
    ADD CONSTRAINT stock_requisitions_requesting_department_id_fkey FOREIGN KEY (requesting_department_id) REFERENCES hms.departments(id);


--
-- Name: stock_transactions stock_transactions_batch_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES hms.inventory_batches(id);


--
-- Name: stock_transactions stock_transactions_from_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_from_location_id_fkey FOREIGN KEY (from_location_id) REFERENCES hms.inventory_locations(id);


--
-- Name: stock_transactions stock_transactions_item_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_item_id_fkey FOREIGN KEY (item_id) REFERENCES hms.inventory_items(id);


--
-- Name: stock_transactions stock_transactions_performed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_performed_by_user_id_fkey FOREIGN KEY (performed_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: stock_transactions stock_transactions_to_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.stock_transactions
    ADD CONSTRAINT stock_transactions_to_location_id_fkey FOREIGN KEY (to_location_id) REFERENCES hms.inventory_locations(id);


--
-- Name: suppliers suppliers_created_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.suppliers
    ADD CONSTRAINT suppliers_created_by_fkey FOREIGN KEY (created_by) REFERENCES hms.app_users(id) ON DELETE SET NULL;


--
-- Name: suppliers suppliers_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.suppliers
    ADD CONSTRAINT suppliers_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: suppliers suppliers_updated_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.suppliers
    ADD CONSTRAINT suppliers_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES hms.app_users(id) ON DELETE SET NULL;


--
-- Name: surgery_postop_recoveries surgery_postop_assessed_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_assessed_staff_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: surgery_postop_recoveries surgery_postop_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: surgery_postop_recoveries surgery_postop_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: surgery_postop_recoveries surgery_postop_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: surgery_postop_recoveries surgery_postop_recovery_location_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_recovery_location_fkey FOREIGN KEY (recovery_location_id) REFERENCES hms.locations(id);


--
-- Name: surgery_postop_recoveries surgery_postop_request_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_request_fkey FOREIGN KEY (surgery_request_id) REFERENCES hms.service_requests(id);


--
-- Name: surgery_postop_recoveries surgery_postop_theatre_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_theatre_fkey FOREIGN KEY (theatre_session_id) REFERENCES hms.operating_theatre_sessions(id);


--
-- Name: surgery_postop_recoveries surgery_postop_transfer_location_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_postop_recoveries
    ADD CONSTRAINT surgery_postop_transfer_location_fkey FOREIGN KEY (transferred_to_location_id) REFERENCES hms.locations(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_consent_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_consent_staff_fkey FOREIGN KEY (consent_obtained_by) REFERENCES hms.staff(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_encounter_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_encounter_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_patient_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_patient_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_procedure_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_procedure_fkey FOREIGN KEY (procedure_id) REFERENCES hms.procedures(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_request_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_request_fkey FOREIGN KEY (surgery_request_id) REFERENCES hms.service_requests(id);


--
-- Name: surgery_preop_assessments surgery_preop_assessments_staff_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.surgery_preop_assessments
    ADD CONSTRAINT surgery_preop_assessments_staff_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: system_settings system_settings_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.system_settings
    ADD CONSTRAINT system_settings_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: system_settings system_settings_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.system_settings
    ADD CONSTRAINT system_settings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: system_settings system_settings_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.system_settings
    ADD CONSTRAINT system_settings_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: tasks tasks_assigned_to_role_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_assigned_to_role_id_fkey FOREIGN KEY (assigned_to_role_id) REFERENCES hms.roles(id);


--
-- Name: tasks tasks_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES hms.app_users(id);


--
-- Name: tasks tasks_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id);


--
-- Name: tasks tasks_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: tasks tasks_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: tasks tasks_organization_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES hms.organizations(id);


--
-- Name: tasks tasks_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.tasks
    ADD CONSTRAINT tasks_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: transfer_handovers transfer_handovers_handed_over_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.transfer_handovers
    ADD CONSTRAINT transfer_handovers_handed_over_by_staff_id_fkey FOREIGN KEY (handed_over_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: transfer_handovers transfer_handovers_received_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.transfer_handovers
    ADD CONSTRAINT transfer_handovers_received_by_staff_id_fkey FOREIGN KEY (received_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: transfer_handovers transfer_handovers_transfer_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.transfer_handovers
    ADD CONSTRAINT transfer_handovers_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES hms.patient_transfers(id) ON DELETE CASCADE;


--
-- Name: triage_assessments triage_assessments_assessed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.triage_assessments
    ADD CONSTRAINT triage_assessments_assessed_by_staff_id_fkey FOREIGN KEY (assessed_by_staff_id) REFERENCES hms.staff(id);


--
-- Name: triage_assessments triage_assessments_encounter_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.triage_assessments
    ADD CONSTRAINT triage_assessments_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES hms.encounters(id);


--
-- Name: triage_assessments triage_assessments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.triage_assessments
    ADD CONSTRAINT triage_assessments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: user_roles user_roles_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: user_roles user_roles_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES hms.roles(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES hms.app_users(id) ON DELETE CASCADE;


--
-- Name: ventilator_assignments ventilator_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES hms.staff(id);


--
-- Name: ventilator_assignments ventilator_assignments_icu_stay_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_icu_stay_id_fkey FOREIGN KEY (icu_stay_id) REFERENCES hms.icu_stays(id);


--
-- Name: ventilator_assignments ventilator_assignments_patient_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES hms.patients(id);


--
-- Name: ventilator_assignments ventilator_assignments_released_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_released_by_fkey FOREIGN KEY (released_by) REFERENCES hms.staff(id);


--
-- Name: ventilator_assignments ventilator_assignments_ventilator_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_assignments
    ADD CONSTRAINT ventilator_assignments_ventilator_id_fkey FOREIGN KEY (ventilator_id) REFERENCES hms.ventilators(id);


--
-- Name: ventilator_events ventilator_events_staff_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_events
    ADD CONSTRAINT ventilator_events_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES hms.staff(id);


--
-- Name: ventilator_events ventilator_events_ventilator_assignment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_events
    ADD CONSTRAINT ventilator_events_ventilator_assignment_id_fkey FOREIGN KEY (ventilator_assignment_id) REFERENCES hms.ventilator_assignments(id);


--
-- Name: ventilator_settings ventilator_settings_recorded_by_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_settings
    ADD CONSTRAINT ventilator_settings_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES hms.staff(id);


--
-- Name: ventilator_settings ventilator_settings_ventilator_assignment_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilator_settings
    ADD CONSTRAINT ventilator_settings_ventilator_assignment_id_fkey FOREIGN KEY (ventilator_assignment_id) REFERENCES hms.ventilator_assignments(id);


--
-- Name: ventilators ventilators_asset_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilators
    ADD CONSTRAINT ventilators_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES hms.assets(id);


--
-- Name: ventilators ventilators_current_icu_bed_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilators
    ADD CONSTRAINT ventilators_current_icu_bed_id_fkey FOREIGN KEY (current_icu_bed_id) REFERENCES hms.icu_beds(id);


--
-- Name: ventilators ventilators_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.ventilators
    ADD CONSTRAINT ventilators_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: wards wards_department_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.wards
    ADD CONSTRAINT wards_department_id_fkey FOREIGN KEY (department_id) REFERENCES hms.departments(id);


--
-- Name: wards wards_facility_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.wards
    ADD CONSTRAINT wards_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES hms.facilities(id);


--
-- Name: wards wards_location_id_fkey; Type: FK CONSTRAINT; Schema: hms; Owner: -
--

ALTER TABLE ONLY hms.wards
    ADD CONSTRAINT wards_location_id_fkey FOREIGN KEY (location_id) REFERENCES hms.locations(id);


--
-- PostgreSQL database dump complete
--

\unrestrict C7hMNRilR6uAqAKLccCRrqxbYCq6w7TgZl8n6MTdJug4fgVCIi4BNcrjl824PBk

