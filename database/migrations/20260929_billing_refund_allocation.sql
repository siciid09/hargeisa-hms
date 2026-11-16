-- Links a refund to its original invoice allocation so processing the refund
-- can reopen the correct receivable without rewriting the payment allocation.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations) <> 3
     OR (SELECT count(*) FROM hms.organizations WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B')) <> 3 THEN
    RAISE EXCEPTION 'Billing refund migration stopped: organization inventory changed';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.refunds) THEN
    RAISE EXCEPTION 'Billing refund migration stopped: unexpected existing refund data';
  END IF;
END;
$$;

ALTER TABLE hms.refunds ADD COLUMN IF NOT EXISTS invoice_id uuid;
CREATE INDEX IF NOT EXISTS idx_billing_refunds_org_invoice
  ON hms.refunds (organization_id, invoice_id, requested_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_invoice_tenant_fkey') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_invoice_tenant_fkey
      FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
END;
$$;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_invoice_tenant_fkey;

COMMIT;
