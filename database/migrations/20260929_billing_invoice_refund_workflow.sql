-- Permit only the invoice balance/state change needed when an approved
-- invoice-linked refund is processed.  The migration is additive and will
-- stop if financial records have appeared before the workflow hardening.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations) <> 3 OR EXISTS (
    SELECT 1 FROM hms.organizations
    WHERE name NOT IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B')
  ) THEN
    RAISE EXCEPTION 'Billing refund workflow migration stopped: organization inventory changed';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.invoices) THEN
    RAISE EXCEPTION 'Billing refund workflow migration stopped: invoice data requires review';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION hms.billing_guard_invoice_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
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

COMMIT;
