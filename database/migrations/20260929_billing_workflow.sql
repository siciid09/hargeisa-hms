-- Billing foundation. Reuses the existing hms financial tables and adds only
-- workflow, tenant, history, pricing and idempotency structures.
-- Apply only after the main HMS project identity and empty-table preflight pass.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
DECLARE
  org_count integer;
  names_match boolean;
  total_rows bigint;
  invalid_constraints integer;
  rls_tables integer;
BEGIN
  SELECT count(*),
         bool_and(name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B'))
    INTO org_count, names_match
  FROM hms.organizations;
  IF org_count <> 3 OR NOT names_match THEN
    RAISE EXCEPTION 'Billing migration stopped: organization inventory changed';
  END IF;

  SELECT sum(n) INTO total_rows FROM (
    SELECT count(*) n FROM hms.charge_catalog UNION ALL
    SELECT count(*) FROM hms.encounter_charges UNION ALL
    SELECT count(*) FROM hms.price_lists UNION ALL
    SELECT count(*) FROM hms.price_list_items UNION ALL
    SELECT count(*) FROM hms.patient_accounts UNION ALL
    SELECT count(*) FROM hms.invoices UNION ALL
    SELECT count(*) FROM hms.invoice_items UNION ALL
    SELECT count(*) FROM hms.payments UNION ALL
    SELECT count(*) FROM hms.payment_allocations UNION ALL
    SELECT count(*) FROM hms.refunds UNION ALL
    SELECT count(*) FROM hms.payers UNION ALL
    SELECT count(*) FROM hms.patient_coverages UNION ALL
    SELECT count(*) FROM hms.claims UNION ALL
    SELECT count(*) FROM hms.expenses
  ) counts;
  IF total_rows <> 0 THEN
    RAISE EXCEPTION 'Billing migration stopped: financial tables are no longer empty';
  END IF;

  SELECT count(*) INTO invalid_constraints
  FROM pg_constraint c
  WHERE c.connamespace = 'hms'::regnamespace
    AND c.conrelid IN (
      'hms.charge_catalog'::regclass, 'hms.encounter_charges'::regclass,
      'hms.price_lists'::regclass, 'hms.price_list_items'::regclass,
      'hms.patient_accounts'::regclass, 'hms.invoices'::regclass,
      'hms.invoice_items'::regclass, 'hms.payments'::regclass,
      'hms.payment_allocations'::regclass, 'hms.refunds'::regclass,
      'hms.payers'::regclass, 'hms.patient_coverages'::regclass,
      'hms.claims'::regclass, 'hms.expenses'::regclass
    ) AND NOT c.convalidated;
  IF invalid_constraints <> 0 THEN
    RAISE EXCEPTION 'Billing migration stopped: an existing financial constraint is not validated';
  END IF;

  SELECT count(*) INTO rls_tables
  FROM pg_class c
  WHERE c.oid IN (
    'hms.charge_catalog'::regclass, 'hms.encounter_charges'::regclass,
    'hms.price_lists'::regclass, 'hms.price_list_items'::regclass,
    'hms.patient_accounts'::regclass, 'hms.invoices'::regclass,
    'hms.invoice_items'::regclass, 'hms.payments'::regclass,
    'hms.payment_allocations'::regclass, 'hms.refunds'::regclass,
    'hms.payers'::regclass, 'hms.patient_coverages'::regclass,
    'hms.claims'::regclass, 'hms.expenses'::regclass
  ) AND (c.relrowsecurity OR c.relforcerowsecurity);
  IF rls_tables <> 0 THEN
    RAISE EXCEPTION 'Billing migration stopped: financial RLS state changed';
  END IF;
END;
$$;

-- Composite tenant keys support same-organization foreign keys below.
CREATE UNIQUE INDEX IF NOT EXISTS patients_organization_id_id_billing_key
  ON hms.patients (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS facilities_organization_id_id_billing_key
  ON hms.facilities (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS charge_catalog_organization_id_id_billing_key
  ON hms.charge_catalog (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS price_lists_organization_id_id_billing_key
  ON hms.price_lists (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS patient_accounts_organization_id_id_billing_key
  ON hms.patient_accounts (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_organization_id_id_billing_key
  ON hms.invoices (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_organization_id_id_billing_key
  ON hms.payments (organization_id, id);

ALTER TABLE hms.price_lists
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE hms.price_list_items
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
UPDATE hms.price_list_items pli
SET organization_id = pl.organization_id
FROM hms.price_lists pl
WHERE pli.price_list_id = pl.id AND pli.organization_id IS NULL;
ALTER TABLE hms.price_list_items ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE hms.patient_accounts
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE hms.encounter_charges
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS admission_id uuid,
  ADD COLUMN IF NOT EXISTS currency character(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS charged_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS charged_by_staff_id uuid,
  ADD COLUMN IF NOT EXISTS reserved_invoice_id uuid,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversed_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS reversal_reason text;
UPDATE hms.encounter_charges ec
SET organization_id = p.organization_id
FROM hms.patients p
WHERE ec.patient_id = p.id AND ec.organization_id IS NULL;
ALTER TABLE hms.encounter_charges ALTER COLUMN organization_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS encounter_charges_organization_id_id_billing_key
  ON hms.encounter_charges (organization_id, id);

ALTER TABLE hms.invoices
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS issued_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS corrects_invoice_id uuid,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE hms.invoice_items
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
UPDATE hms.invoice_items ii
SET organization_id = i.organization_id
FROM hms.invoices i
WHERE ii.invoice_id = i.id AND ii.organization_id IS NULL;
ALTER TABLE hms.invoice_items ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE hms.payments
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS reversed_by_user_id uuid;
ALTER TABLE hms.payment_allocations
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS allocated_at timestamptz NOT NULL DEFAULT now();
UPDATE hms.payment_allocations a
SET organization_id = p.organization_id
FROM hms.payments p
WHERE a.payment_id = p.id AND a.organization_id IS NULL;
ALTER TABLE hms.payment_allocations ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE hms.refunds
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS rejected_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE hms.refunds r
SET organization_id = p.organization_id
FROM hms.payments p
WHERE r.payment_id = p.id AND r.organization_id IS NULL;
ALTER TABLE hms.refunds ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.refunds ALTER COLUMN patient_id SET NOT NULL;

-- Fixed monetary precision; all conversion preconditions were guarded above.
ALTER TABLE hms.charge_catalog ALTER COLUMN default_price TYPE numeric(14,2) USING default_price::numeric(14,2);
ALTER TABLE hms.encounter_charges
  ALTER COLUMN quantity TYPE numeric(12,3) USING quantity::numeric(12,3),
  ALTER COLUMN unit_price TYPE numeric(14,2) USING unit_price::numeric(14,2),
  ALTER COLUMN discount_amount TYPE numeric(14,2) USING discount_amount::numeric(14,2),
  ALTER COLUMN tax_amount TYPE numeric(14,2) USING tax_amount::numeric(14,2),
  ALTER COLUMN total_amount TYPE numeric(14,2) USING total_amount::numeric(14,2);
ALTER TABLE hms.price_list_items ALTER COLUMN price TYPE numeric(14,2) USING price::numeric(14,2);
ALTER TABLE hms.patient_accounts ALTER COLUMN credit_limit TYPE numeric(14,2) USING credit_limit::numeric(14,2);
ALTER TABLE hms.invoices
  ALTER COLUMN subtotal TYPE numeric(14,2) USING subtotal::numeric(14,2),
  ALTER COLUMN discount_amount TYPE numeric(14,2) USING discount_amount::numeric(14,2),
  ALTER COLUMN tax_amount TYPE numeric(14,2) USING tax_amount::numeric(14,2),
  ALTER COLUMN total_amount TYPE numeric(14,2) USING total_amount::numeric(14,2),
  ALTER COLUMN paid_amount TYPE numeric(14,2) USING paid_amount::numeric(14,2),
  ALTER COLUMN balance_amount TYPE numeric(14,2) USING balance_amount::numeric(14,2);
ALTER TABLE hms.invoice_items
  ALTER COLUMN quantity TYPE numeric(12,3) USING quantity::numeric(12,3),
  ALTER COLUMN unit_price TYPE numeric(14,2) USING unit_price::numeric(14,2),
  ALTER COLUMN discount_amount TYPE numeric(14,2) USING discount_amount::numeric(14,2),
  ALTER COLUMN tax_amount TYPE numeric(14,2) USING tax_amount::numeric(14,2),
  ALTER COLUMN line_total TYPE numeric(14,2) USING line_total::numeric(14,2);
ALTER TABLE hms.payments ALTER COLUMN amount TYPE numeric(14,2) USING amount::numeric(14,2);
ALTER TABLE hms.payment_allocations ALTER COLUMN amount TYPE numeric(14,2) USING amount::numeric(14,2);
ALTER TABLE hms.refunds ALTER COLUMN amount TYPE numeric(14,2) USING amount::numeric(14,2);
ALTER TABLE hms.claims
  ALTER COLUMN claimed_amount TYPE numeric(14,2) USING claimed_amount::numeric(14,2),
  ALTER COLUMN approved_amount TYPE numeric(14,2) USING approved_amount::numeric(14,2);
ALTER TABLE hms.expenses ALTER COLUMN amount TYPE numeric(14,2) USING amount::numeric(14,2);

CREATE TABLE IF NOT EXISTS hms.billing_number_sequences (
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  document_type text NOT NULL CHECK (document_type IN ('account','invoice','payment')),
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value > 0),
  PRIMARY KEY (organization_id, document_type)
);

CREATE TABLE IF NOT EXISTS hms.billing_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  invoice_id uuid NOT NULL,
  discount_type text NOT NULL CHECK (discount_type IN ('amount','percent')),
  requested_value numeric(14,2) NOT NULL CHECK (requested_value > 0),
  calculated_amount numeric(14,2),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected')),
  idempotency_key text NOT NULL,
  requested_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  approved_by_user_id uuid REFERENCES hms.app_users(id),
  approved_at timestamptz,
  rejected_by_user_id uuid REFERENCES hms.app_users(id),
  rejected_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  CONSTRAINT billing_discounts_percent_range_check
    CHECK (discount_type <> 'percent' OR requested_value <= 100),
  CONSTRAINT billing_discounts_approval_check
    CHECK ((status = 'approved' AND calculated_amount IS NOT NULL AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
        OR (status <> 'approved' AND calculated_amount IS NULL AND approved_by_user_id IS NULL AND approved_at IS NULL)),
  CONSTRAINT billing_discounts_rejection_check
    CHECK ((status = 'rejected' AND rejected_by_user_id IS NOT NULL AND rejected_at IS NOT NULL AND length(btrim(coalesce(rejection_reason,''))) > 0)
        OR (status <> 'rejected' AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL))
);

-- Number allocation is atomic through a single upserted sequence row.
CREATE INDEX IF NOT EXISTS idx_billing_prices_org_service_dates
  ON hms.price_list_items (organization_id, charge_id, price_list_id);
CREATE INDEX IF NOT EXISTS idx_billing_charges_org_patient_date
  ON hms.encounter_charges (organization_id, patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_charges_org_status_date
  ON hms.encounter_charges (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_charges_org_admission
  ON hms.encounter_charges (organization_id, admission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_org_patient_date
  ON hms.invoices (organization_id, patient_id, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_org_status_date
  ON hms.invoices (organization_id, status, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_billing_payments_org_patient_date
  ON hms.payments (organization_id, patient_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_refunds_org_payment
  ON hms.refunds (organization_id, payment_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_discounts_org_invoice
  ON hms.billing_discounts (organization_id, invoice_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_accounts_one_per_patient
  ON hms.patient_accounts (organization_id, patient_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_charge_source
  ON hms.encounter_charges (organization_id, source_type, source_id)
  WHERE source_type IS NOT NULL AND source_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_charge_idempotency
  ON hms.encounter_charges (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_invoice_idempotency
  ON hms.invoices (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_payment_idempotency
  ON hms.payments (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_payment_provider_reference
  ON hms.payments (organization_id, payment_method, provider_reference)
  WHERE provider_reference IS NOT NULL AND length(btrim(provider_reference)) > 0;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_allocations_payment_invoice
  ON hms.payment_allocations (organization_id, payment_id, invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_allocations_idempotency
  ON hms.payment_allocations (organization_id, payment_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_refunds_idempotency
  ON hms.refunds (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_lists'::regclass AND conname='billing_price_list_date_check') THEN
    ALTER TABLE hms.price_lists ADD CONSTRAINT billing_price_list_date_check
      CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_lists'::regclass AND conname='billing_price_list_currency_check') THEN
    ALTER TABLE hms.price_lists ADD CONSTRAINT billing_price_list_currency_check
      CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_list_items'::regclass AND conname='billing_price_list_item_nonnegative_check') THEN
    ALTER TABLE hms.price_list_items ADD CONSTRAINT billing_price_list_item_nonnegative_check CHECK (price >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.patient_accounts'::regclass AND conname='billing_account_status_check') THEN
    ALTER TABLE hms.patient_accounts ADD CONSTRAINT billing_account_status_check CHECK (status IN ('active','on_hold','closed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.patient_accounts'::regclass AND conname='billing_account_credit_nonnegative_check') THEN
    ALTER TABLE hms.patient_accounts ADD CONSTRAINT billing_account_credit_nonnegative_check CHECK (credit_limit IS NULL OR credit_limit >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_status_check') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_status_check
      CHECK (status IN ('unbilled','reserved','invoiced','reversed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_amount_check') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_amount_check
      CHECK (quantity > 0 AND unit_price >= 0 AND discount_amount >= 0 AND tax_amount >= 0
        AND discount_amount <= round(quantity * unit_price,2)
        AND total_amount = round(quantity * unit_price - discount_amount + tax_amount,2)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_currency_check') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_currency_check CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_source_pair_check') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_source_pair_check
      CHECK ((source_type IS NULL) = (source_id IS NULL)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_reservation_check') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_reservation_check
      CHECK ((status IN ('reserved','invoiced')) = (reserved_invoice_id IS NOT NULL)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_status_check') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_status_check
      CHECK (status IN ('draft','issued','partially_paid','paid','cancelled','void')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_totals_check') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_totals_check
      CHECK (subtotal >= 0 AND discount_amount >= 0 AND tax_amount >= 0 AND total_amount >= 0
        AND discount_amount <= subtotal AND total_amount = subtotal - discount_amount + tax_amount
        AND paid_amount >= 0 AND paid_amount <= total_amount
        AND balance_amount >= 0 AND balance_amount = total_amount - paid_amount) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_currency_check') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_currency_check CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_lifecycle_check') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_lifecycle_check CHECK (
      (status = 'draft' AND finalized_at IS NULL AND cancelled_at IS NULL)
      OR (status IN ('issued','partially_paid','paid') AND finalized_at IS NOT NULL AND finalized_by IS NOT NULL AND issued_by_user_id IS NOT NULL AND cancelled_at IS NULL)
      OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND length(btrim(coalesce(cancellation_reason,''))) > 0)
      OR (status = 'void' AND finalized_at IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND length(btrim(coalesce(cancellation_reason,''))) > 0)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoice_items'::regclass AND conname='billing_invoice_item_totals_check') THEN
    ALTER TABLE hms.invoice_items ADD CONSTRAINT billing_invoice_item_totals_check
      CHECK (quantity > 0 AND unit_price >= 0 AND discount_amount >= 0 AND tax_amount >= 0
        AND discount_amount <= round(quantity * unit_price,2)
        AND line_total = round(quantity * unit_price - discount_amount + tax_amount,2)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_status_check') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_status_check CHECK (status IN ('completed','reversed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_amount_check') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_amount_check CHECK (amount > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_method_check') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_method_check
      CHECK (payment_method IN ('cash','card','bank_transfer','mobile_money','other')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_currency_check') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_currency_check CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_reversal_check') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_reversal_check
      CHECK ((status = 'completed' AND reversed_at IS NULL AND reversal_reason IS NULL)
          OR (status = 'reversed' AND reversed_at IS NOT NULL AND reversed_by_user_id IS NOT NULL AND length(btrim(coalesce(reversal_reason,''))) > 0)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payment_allocations'::regclass AND conname='billing_allocation_amount_check') THEN
    ALTER TABLE hms.payment_allocations ADD CONSTRAINT billing_allocation_amount_check CHECK (amount > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_status_check') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_status_check
      CHECK (status IN ('requested','approved','rejected','processed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_amount_check') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_amount_check CHECK (amount > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_lifecycle_check') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_lifecycle_check CHECK (
      (status = 'requested' AND requested_by IS NOT NULL AND approved_by IS NULL AND processed_by IS NULL AND rejected_by_user_id IS NULL)
      OR (status = 'approved' AND requested_by IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND processed_by IS NULL AND rejected_by_user_id IS NULL)
      OR (status = 'rejected' AND requested_by IS NOT NULL AND rejected_by_user_id IS NOT NULL AND rejected_at IS NOT NULL AND length(btrim(coalesce(rejection_reason,''))) > 0)
      OR (status = 'processed' AND requested_by IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND processed_by IS NOT NULL AND processed_at IS NOT NULL)
    ) NOT VALID;
  END IF;
END;
$$;

-- Cross-tenant relationships are also guarded at the database boundary.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_list_items'::regclass AND conname='billing_price_item_list_tenant_fkey') THEN
    ALTER TABLE hms.price_list_items ADD CONSTRAINT billing_price_item_list_tenant_fkey
      FOREIGN KEY (organization_id, price_list_id) REFERENCES hms.price_lists(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_list_items'::regclass AND conname='billing_price_item_charge_tenant_fkey') THEN
    ALTER TABLE hms.price_list_items ADD CONSTRAINT billing_price_item_charge_tenant_fkey
      FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_patient_tenant_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_patient_tenant_fkey
      FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_catalog_tenant_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_catalog_tenant_fkey
      FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_admission_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_admission_fkey
      FOREIGN KEY (admission_id) REFERENCES hms.admissions(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_actor_user_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_actor_user_fkey
      FOREIGN KEY (charged_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_actor_staff_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_actor_staff_fkey
      FOREIGN KEY (charged_by_staff_id) REFERENCES hms.staff(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.encounter_charges'::regclass AND conname='billing_charge_invoice_tenant_fkey') THEN
    ALTER TABLE hms.encounter_charges ADD CONSTRAINT billing_charge_invoice_tenant_fkey
      FOREIGN KEY (organization_id, reserved_invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_patient_tenant_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_patient_tenant_fkey
      FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_facility_tenant_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_facility_tenant_fkey
      FOREIGN KEY (organization_id, facility_id) REFERENCES hms.facilities(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_account_tenant_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_account_tenant_fkey
      FOREIGN KEY (organization_id, patient_account_id) REFERENCES hms.patient_accounts(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_corrects_tenant_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_corrects_tenant_fkey
      FOREIGN KEY (organization_id, corrects_invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_created_user_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_created_user_fkey
      FOREIGN KEY (created_by) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_finalized_user_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_finalized_user_fkey
      FOREIGN KEY (finalized_by) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_issued_user_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_issued_user_fkey
      FOREIGN KEY (issued_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoices'::regclass AND conname='billing_invoice_cancelled_user_fkey') THEN
    ALTER TABLE hms.invoices ADD CONSTRAINT billing_invoice_cancelled_user_fkey
      FOREIGN KEY (cancelled_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoice_items'::regclass AND conname='billing_invoice_item_tenant_fkey') THEN
    ALTER TABLE hms.invoice_items ADD CONSTRAINT billing_invoice_item_tenant_fkey
      FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoice_items'::regclass AND conname='billing_invoice_item_charge_tenant_fkey') THEN
    ALTER TABLE hms.invoice_items ADD CONSTRAINT billing_invoice_item_charge_tenant_fkey
      FOREIGN KEY (organization_id, encounter_charge_id) REFERENCES hms.encounter_charges(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoice_items'::regclass AND conname='billing_invoice_item_catalog_tenant_fkey') THEN
    ALTER TABLE hms.invoice_items ADD CONSTRAINT billing_invoice_item_catalog_tenant_fkey
      FOREIGN KEY (organization_id, charge_id) REFERENCES hms.charge_catalog(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.invoice_items'::regclass AND conname='billing_invoice_item_actor_fkey') THEN
    ALTER TABLE hms.invoice_items ADD CONSTRAINT billing_invoice_item_actor_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_patient_tenant_fkey') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_patient_tenant_fkey
      FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_invoice_tenant_fkey') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_invoice_tenant_fkey
      FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_created_user_fkey') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_created_user_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payment_allocations'::regclass AND conname='billing_allocation_payment_tenant_fkey') THEN
    ALTER TABLE hms.payment_allocations ADD CONSTRAINT billing_allocation_payment_tenant_fkey
      FOREIGN KEY (organization_id, payment_id) REFERENCES hms.payments(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payment_allocations'::regclass AND conname='billing_allocation_invoice_tenant_fkey') THEN
    ALTER TABLE hms.payment_allocations ADD CONSTRAINT billing_allocation_invoice_tenant_fkey
      FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payment_allocations'::regclass AND conname='billing_allocation_actor_fkey') THEN
    ALTER TABLE hms.payment_allocations ADD CONSTRAINT billing_allocation_actor_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_payment_tenant_fkey') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_payment_tenant_fkey
      FOREIGN KEY (organization_id, payment_id) REFERENCES hms.payments(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_patient_tenant_fkey') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_patient_tenant_fkey
      FOREIGN KEY (organization_id, patient_id) REFERENCES hms.patients(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.billing_discounts'::regclass AND conname='billing_discount_invoice_tenant_fkey') THEN
    ALTER TABLE hms.billing_discounts ADD CONSTRAINT billing_discount_invoice_tenant_fkey
      FOREIGN KEY (organization_id, invoice_id) REFERENCES hms.invoices(organization_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_lists'::regclass AND conname='billing_price_list_created_user_fkey') THEN
    ALTER TABLE hms.price_lists ADD CONSTRAINT billing_price_list_created_user_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.price_list_items'::regclass AND conname='billing_price_item_created_user_fkey') THEN
    ALTER TABLE hms.price_list_items ADD CONSTRAINT billing_price_item_created_user_fkey
      FOREIGN KEY (created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.payments'::regclass AND conname='billing_payment_reversed_user_fkey') THEN
    ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_reversed_user_fkey
      FOREIGN KEY (reversed_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.refunds'::regclass AND conname='billing_refund_rejected_user_fkey') THEN
    ALTER TABLE hms.refunds ADD CONSTRAINT billing_refund_rejected_user_fkey
      FOREIGN KEY (rejected_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.price_list_items VALIDATE CONSTRAINT billing_price_item_list_tenant_fkey;
ALTER TABLE hms.price_list_items VALIDATE CONSTRAINT billing_price_item_charge_tenant_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_patient_tenant_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_catalog_tenant_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_admission_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_actor_user_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_actor_staff_fkey;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_invoice_tenant_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_patient_tenant_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_facility_tenant_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_account_tenant_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_corrects_tenant_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_created_user_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_finalized_user_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_issued_user_fkey;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_cancelled_user_fkey;
ALTER TABLE hms.invoice_items VALIDATE CONSTRAINT billing_invoice_item_tenant_fkey;
ALTER TABLE hms.invoice_items VALIDATE CONSTRAINT billing_invoice_item_charge_tenant_fkey;
ALTER TABLE hms.invoice_items VALIDATE CONSTRAINT billing_invoice_item_catalog_tenant_fkey;
ALTER TABLE hms.invoice_items VALIDATE CONSTRAINT billing_invoice_item_actor_fkey;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_patient_tenant_fkey;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_invoice_tenant_fkey;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_created_user_fkey;
ALTER TABLE hms.payment_allocations VALIDATE CONSTRAINT billing_allocation_payment_tenant_fkey;
ALTER TABLE hms.payment_allocations VALIDATE CONSTRAINT billing_allocation_invoice_tenant_fkey;
ALTER TABLE hms.payment_allocations VALIDATE CONSTRAINT billing_allocation_actor_fkey;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_payment_tenant_fkey;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_patient_tenant_fkey;

ALTER TABLE hms.price_lists VALIDATE CONSTRAINT billing_price_list_date_check;
ALTER TABLE hms.price_lists VALIDATE CONSTRAINT billing_price_list_currency_check;
ALTER TABLE hms.price_list_items VALIDATE CONSTRAINT billing_price_list_item_nonnegative_check;
ALTER TABLE hms.patient_accounts VALIDATE CONSTRAINT billing_account_status_check;
ALTER TABLE hms.patient_accounts VALIDATE CONSTRAINT billing_account_credit_nonnegative_check;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_status_check;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_amount_check;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_currency_check;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_source_pair_check;
ALTER TABLE hms.encounter_charges VALIDATE CONSTRAINT billing_charge_reservation_check;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_status_check;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_totals_check;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_currency_check;
ALTER TABLE hms.invoices VALIDATE CONSTRAINT billing_invoice_lifecycle_check;
ALTER TABLE hms.invoice_items VALIDATE CONSTRAINT billing_invoice_item_totals_check;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_status_check;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_amount_check;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_method_check;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_currency_check;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_reversal_check;
ALTER TABLE hms.payment_allocations VALIDATE CONSTRAINT billing_allocation_amount_check;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_status_check;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_amount_check;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_lifecycle_check;
ALTER TABLE hms.billing_discounts VALIDATE CONSTRAINT billing_discount_invoice_tenant_fkey;
ALTER TABLE hms.price_lists VALIDATE CONSTRAINT billing_price_list_created_user_fkey;
ALTER TABLE hms.price_list_items VALIDATE CONSTRAINT billing_price_item_created_user_fkey;
ALTER TABLE hms.payments VALIDATE CONSTRAINT billing_payment_reversed_user_fkey;
ALTER TABLE hms.refunds VALIDATE CONSTRAINT billing_refund_rejected_user_fkey;

CREATE OR REPLACE FUNCTION hms.billing_guard_invoice_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE workflow text := current_setting('hms.billing_workflow', true);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Billing invoices are retained; use a workflow action';
  END IF;
  IF OLD.status = 'draft' THEN
    IF NEW.status = 'issued' AND workflow IS DISTINCT FROM 'issue_invoice' THEN
      RAISE EXCEPTION 'Invoice issue must use the issue workflow';
    ELSIF NEW.status = 'cancelled' AND workflow IS DISTINCT FROM 'cancel_invoice' THEN
      RAISE EXCEPTION 'Invoice cancellation must use the cancel workflow';
    ELSIF NEW.status NOT IN ('draft','issued','cancelled') THEN
      RAISE EXCEPTION 'Invalid invoice transition from draft';
    END IF;
  ELSE
    IF workflow = 'allocate_payment' AND OLD.status NOT IN ('issued','partially_paid') THEN
      RAISE EXCEPTION 'Only an issued invoice can receive a payment allocation';
    ELSIF workflow = 'void_invoice' AND OLD.status <> 'issued' THEN
      RAISE EXCEPTION 'Only an unpaid issued invoice can be voided';
    ELSIF workflow = 'correct_invoice' AND OLD.status <> 'issued' THEN
      RAISE EXCEPTION 'Only an unpaid issued invoice can be corrected';
    ELSIF workflow NOT IN ('allocate_payment','void_invoice','correct_invoice') OR workflow IS NULL THEN
      RAISE EXCEPTION 'Issued financial history can only change through a controlled workflow';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_billing_invoice_mutation ON hms.invoices;
CREATE TRIGGER trg_billing_invoice_mutation BEFORE UPDATE OR DELETE ON hms.invoices
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_invoice_mutation();

CREATE OR REPLACE FUNCTION hms.billing_guard_invoice_item_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER IF EXISTS trg_billing_invoice_item_mutation ON hms.invoice_items;
CREATE TRIGGER trg_billing_invoice_item_mutation BEFORE INSERT OR UPDATE OR DELETE ON hms.invoice_items
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_invoice_item_mutation();

CREATE OR REPLACE FUNCTION hms.billing_guard_payment_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER IF EXISTS trg_billing_payment_mutation ON hms.payments;
CREATE TRIGGER trg_billing_payment_mutation BEFORE UPDATE OR DELETE ON hms.payments
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_payment_mutation();

CREATE OR REPLACE FUNCTION hms.billing_guard_charge_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE workflow text := current_setting('hms.billing_workflow', true);
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Charges cannot be deleted; use reverse action'; END IF;
  IF coalesce(workflow,'') NOT IN ('reserve_charge','issue_invoice','release_charge','reverse_charge','correct_invoice') THEN
    RAISE EXCEPTION 'Charges are immutable except for controlled billing workflow';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_billing_charge_mutation ON hms.encounter_charges;
CREATE TRIGGER trg_billing_charge_mutation BEFORE UPDATE OR DELETE ON hms.encounter_charges
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_charge_mutation();

CREATE OR REPLACE FUNCTION hms.billing_assert_price_scope_and_overlap()
RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER IF EXISTS trg_billing_price_item_scope_overlap ON hms.price_list_items;
CREATE TRIGGER trg_billing_price_item_scope_overlap BEFORE INSERT OR UPDATE ON hms.price_list_items
FOR EACH ROW EXECUTE FUNCTION hms.billing_assert_price_scope_and_overlap();

CREATE OR REPLACE FUNCTION hms.billing_guard_price_item_history()
RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER IF EXISTS trg_billing_price_item_history ON hms.price_list_items;
CREATE TRIGGER trg_billing_price_item_history BEFORE UPDATE OR DELETE ON hms.price_list_items
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_price_item_history();

CREATE OR REPLACE FUNCTION hms.billing_assert_price_list_update()
RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER IF EXISTS trg_billing_price_list_overlap ON hms.price_lists;
CREATE TRIGGER trg_billing_price_list_overlap BEFORE UPDATE OF active,effective_from,effective_to,currency ON hms.price_lists
FOR EACH ROW EXECUTE FUNCTION hms.billing_assert_price_list_update();

CREATE OR REPLACE FUNCTION hms.billing_set_refund_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
DROP TRIGGER IF EXISTS trg_billing_refunds_updated_at ON hms.refunds;
CREATE TRIGGER trg_billing_refunds_updated_at BEFORE UPDATE ON hms.refunds
FOR EACH ROW EXECUTE FUNCTION hms.billing_set_refund_updated_at();

CREATE OR REPLACE FUNCTION hms.billing_guard_refund_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Refund history cannot be deleted'; END IF;
  IF coalesce(current_setting('hms.billing_workflow', true),'') NOT IN ('approve_refund','reject_refund','process_refund') THEN
    RAISE EXCEPTION 'Refunds can only change through a controlled workflow';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_billing_refund_mutation ON hms.refunds;
CREATE TRIGGER trg_billing_refund_mutation BEFORE UPDATE OR DELETE ON hms.refunds
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_refund_mutation();

CREATE OR REPLACE FUNCTION hms.billing_guard_discount_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Discount history cannot be deleted'; END IF;
  IF OLD.status <> 'requested' OR coalesce(current_setting('hms.billing_workflow', true),'') NOT IN ('approve_discount','reject_discount') THEN
    RAISE EXCEPTION 'Discount requests can only be approved or rejected through workflow actions';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_billing_discount_mutation ON hms.billing_discounts;
CREATE TRIGGER trg_billing_discount_mutation BEFORE UPDATE OR DELETE ON hms.billing_discounts
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_discount_mutation();

CREATE OR REPLACE FUNCTION hms.billing_guard_allocation_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Payment allocations are immutable; use a payment reversal or refund workflow';
END;
$$;
DROP TRIGGER IF EXISTS trg_billing_allocation_mutation ON hms.payment_allocations;
CREATE TRIGGER trg_billing_allocation_mutation BEFORE UPDATE OR DELETE ON hms.payment_allocations
FOR EACH ROW EXECUTE FUNCTION hms.billing_guard_allocation_mutation();

COMMIT;
