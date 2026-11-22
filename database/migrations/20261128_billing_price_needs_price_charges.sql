-- Billing: set the price on "needs price" charges (owner decision 5, 2026-11-22).
-- Automatic charges for a service without a price are created at 0 with needs_price = true, so a
-- service is never free by accident. When Billing later sets the service price, those charges
-- must take the price. Charges are otherwise immutable (hms.billing_guard_charge_mutation), so
-- this adds one narrow workflow, 'price_charge', which may only:
--   - change a charge that is still unbilled and needs_price = true,
--   - set unit_price / total_amount and clear needs_price,
--   - and nothing else (patient, source, quantity, status and the rest stay the same).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION hms.billing_guard_charge_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE workflow text := current_setting('hms.billing_workflow', true);
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Charges cannot be deleted; use reverse action'; END IF;
  IF coalesce(workflow,'') = 'price_charge' THEN
    IF NOT (OLD.needs_price AND OLD.status = 'unbilled' AND NEW.status = 'unbilled' AND NOT NEW.needs_price AND NEW.unit_price > 0
        AND NEW.patient_id = OLD.patient_id AND NEW.encounter_id IS NOT DISTINCT FROM OLD.encounter_id AND NEW.admission_id IS NOT DISTINCT FROM OLD.admission_id
        AND NEW.charge_id IS NOT DISTINCT FROM OLD.charge_id AND NEW.source_type IS NOT DISTINCT FROM OLD.source_type AND NEW.source_id IS NOT DISTINCT FROM OLD.source_id
        AND NEW.quantity = OLD.quantity AND NEW.discount_amount = OLD.discount_amount AND NEW.tax_amount = OLD.tax_amount AND NEW.currency = OLD.currency
        AND NEW.organization_id = OLD.organization_id AND NEW.reserved_invoice_id IS NULL AND NEW.description = OLD.description) THEN
      RAISE EXCEPTION 'Only the price of an unbilled needs-price charge may be set';
    END IF;
    RETURN NEW;
  END IF;
  IF coalesce(workflow,'') NOT IN ('reserve_charge','issue_invoice','release_charge','reverse_charge','correct_invoice') THEN
    RAISE EXCEPTION 'Charges are immutable except for controlled billing workflow';
  END IF;
  RETURN NEW;
END;
$function$;

COMMIT;
