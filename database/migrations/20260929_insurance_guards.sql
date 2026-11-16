-- Add database guards for Insurance lifecycle and immutable history.
-- All business writes still use the application services and same-transaction audit writer.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE OR REPLACE FUNCTION hms.insurance_guard_actor(actor_id uuid, p_organization_id uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM hms.staff s JOIN hms.app_users u ON u.id=s.user_id
    WHERE s.user_id=actor_id AND s.organization_id=p_organization_id AND u.status='active'
  )
$$;

CREATE OR REPLACE FUNCTION hms.insurance_guard_provider_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION hms.insurance_guard_policy_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION hms.insurance_guard_eligibility_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN RAISE EXCEPTION 'Eligibility history is append-only; add a new manual check to correct it'; END IF;
  IF NEW.source<>'manual' OR NOT hms.insurance_guard_actor(NEW.checked_by_user_id,NEW.organization_id) THEN
    RAISE EXCEPTION 'Eligibility checks must be manual and attributed to organization staff';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION hms.insurance_guard_claim_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION hms.insurance_guard_claim_item_workflow()
RETURNS trigger LANGUAGE plpgsql AS $$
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.payers'::regclass AND tgname='insurance_provider_workflow_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER insurance_provider_workflow_guard BEFORE INSERT OR UPDATE OR DELETE ON hms.payers FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_provider_workflow();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.patient_coverages'::regclass AND tgname='insurance_policy_workflow_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER insurance_policy_workflow_guard BEFORE INSERT OR UPDATE OR DELETE ON hms.patient_coverages FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_policy_workflow();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.insurance_eligibility_checks'::regclass AND tgname='insurance_eligibility_immutable' AND NOT tgisinternal) THEN
    CREATE TRIGGER insurance_eligibility_immutable BEFORE INSERT OR UPDATE OR DELETE ON hms.insurance_eligibility_checks FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_eligibility_immutable();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.claims'::regclass AND tgname='insurance_claim_workflow_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER insurance_claim_workflow_guard BEFORE INSERT OR UPDATE OR DELETE ON hms.claims FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_claim_workflow();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.insurance_claim_items'::regclass AND tgname='insurance_claim_item_workflow_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER insurance_claim_item_workflow_guard BEFORE INSERT OR UPDATE OR DELETE ON hms.insurance_claim_items FOR EACH ROW EXECUTE FUNCTION hms.insurance_guard_claim_item_workflow();
  END IF;
END $$;

COMMIT;
