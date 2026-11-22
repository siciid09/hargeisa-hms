-- Billing phase 1 (owner decisions 2026-11-22, BILLING-PROPOSAL.md section 3 items 2-7 + currency).
--
-- 1. Payments: Zaad and eDahab are named mobile-money methods. They require a transaction ID;
--    the existing unique index ux_billing_payment_provider_reference (organization, method,
--    reference) already rejects a reused ID.
-- 2. Charges: needs_price marks a charge created for a service without a price. It is never free
--    by accident: it cannot be paid or invoiced until Billing sets the price.
-- 3. exchange_rates: the finance manager sets the daily USD -> SLSH rate (SLS code). Receipts show
--    both currencies when SLSH is paid.
-- 4. billing_clearances: the audited record when someone serves an unpaid patient (doctor in
--    charge, department head, admin, or automatic for emergency) or approves discharge with a
--    balance (billing officer, finance manager). A reason is always required.
-- 5. Permissions for those actions and the daily cash-up report, granted to the reviewed roles.
-- The admission deposit amount is a hospital setting stored in the existing hms.system_settings.
-- Additive only; no existing rows are changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Zaad / eDahab.
ALTER TABLE hms.payments DROP CONSTRAINT billing_payment_method_check;
ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_method_check
  CHECK (payment_method = ANY (ARRAY['cash', 'card', 'bank_transfer', 'mobile_money', 'zaad', 'edahab', 'other']));
ALTER TABLE hms.payments ADD CONSTRAINT billing_payment_mobile_reference_check
  CHECK (payment_method NOT IN ('zaad', 'edahab') OR length(btrim(coalesce(provider_reference, ''))) >= 4);

-- 2. Needs-price charges.
ALTER TABLE hms.encounter_charges ADD COLUMN needs_price boolean NOT NULL DEFAULT false;

-- 3. Daily exchange rate (1 USD = rate SLSH).
CREATE TABLE hms.exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  rate_date date NOT NULL,
  base_currency character(3) NOT NULL DEFAULT 'USD' CHECK (base_currency = 'USD'),
  quote_currency character(3) NOT NULL DEFAULT 'SLS' CHECK (quote_currency = 'SLS'),
  rate numeric(14, 4) NOT NULL CHECK (rate > 0),
  set_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  set_by_staff_id uuid REFERENCES hms.staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, rate_date, base_currency, quote_currency)
);

-- 4. Clearances (serve unpaid / discharge with balance).
CREATE TABLE hms.billing_clearances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  patient_id uuid NOT NULL REFERENCES hms.patients(id),
  kind text NOT NULL CHECK (kind IN ('serve_unpaid', 'discharge_with_balance')),
  entity_type text NOT NULL CHECK (entity_type IN ('queue_entry', 'lab_order', 'imaging_order', 'service_request', 'medication_request', 'procedure', 'admission', 'encounter')),
  entity_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  basis text NOT NULL CHECK (basis IN ('doctor_in_charge', 'department_head', 'admin', 'emergency', 'billing_officer', 'finance_manager')),
  outstanding_amount numeric(14, 2) CHECK (outstanding_amount IS NULL OR outstanding_amount >= 0),
  currency character(3),
  approved_by_user_id uuid REFERENCES hms.app_users(id),
  approved_by_staff_id uuid REFERENCES hms.staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (basis = 'emergency' OR approved_by_user_id IS NOT NULL)
);
CREATE INDEX billing_clearances_entity_idx ON hms.billing_clearances (organization_id, entity_type, entity_id);
CREATE INDEX billing_clearances_patient_idx ON hms.billing_clearances (organization_id, patient_id, created_at DESC);

-- 5. Permissions and grants (Hargeisa Group Hospital).
INSERT INTO hms.permissions (code, name, module, description)
SELECT v.code, v.name, 'billing', v.description FROM (VALUES
  ('billing.clearance.serve_unpaid', 'Serve an unpaid patient', 'Allow a service before payment, with an audited reason'),
  ('billing.clearance.discharge', 'Approve discharge with balance', 'Approve a discharge while a balance is owed'),
  ('billing.exchange_rates.manage', 'Set the daily exchange rate', 'Set the USD to SLSH rate for the day'),
  ('billing.settings.manage', 'Manage billing settings', 'Set the admission deposit and other billing settings'),
  ('billing.cashup.read', 'Daily cash-up report', 'See the daily cash-up per cashier and method')
) AS v(code, name, description)
WHERE NOT EXISTS (SELECT 1 FROM hms.permissions p WHERE p.code = v.code);

CREATE TEMP TABLE bp1_grants (role_code text, permission_code text) ON COMMIT DROP;
INSERT INTO bp1_grants VALUES
  ('admin', 'billing.clearance.serve_unpaid'), ('admin', 'billing.clearance.discharge'), ('admin', 'billing.exchange_rates.manage'),
  ('admin', 'billing.settings.manage'), ('admin', 'billing.cashup.read'),
  ('department-head', 'billing.clearance.serve_unpaid'),
  ('billing-officer', 'billing.clearance.discharge'), ('billing-officer', 'billing.cashup.read'),
  ('finance-manager', 'billing.clearance.discharge'), ('finance-manager', 'billing.exchange_rates.manage'),
  ('finance-manager', 'billing.settings.manage'), ('finance-manager', 'billing.cashup.read'),
  ('cashier', 'billing.cashup.read');

DO $$
BEGIN
  IF (SELECT count(*) FROM hms.organizations WHERE name = 'Hargeisa Group Hospital') <> 1 THEN
    RAISE EXCEPTION 'Billing phase 1 stopped: expected one Hargeisa Group Hospital organization';
  END IF;
  IF EXISTS (SELECT 1 FROM bp1_grants g WHERE NOT EXISTS (SELECT 1 FROM hms.roles r JOIN hms.organizations o ON o.id = r.organization_id
      WHERE o.name = 'Hargeisa Group Hospital' AND r.code = g.role_code AND r.active)) THEN
    RAISE EXCEPTION 'Billing phase 1 stopped: a reviewed role is missing';
  END IF;
END;
$$;

INSERT INTO hms.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM bp1_grants g
JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code AND r.active
JOIN hms.permissions p ON p.code = g.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM bp1_grants g JOIN hms.organizations o ON o.name = 'Hargeisa Group Hospital'
      JOIN hms.roles r ON r.organization_id = o.id AND r.code = g.role_code
      JOIN hms.permissions p ON p.code = g.permission_code
      JOIN hms.role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id) <> (SELECT count(*) FROM bp1_grants) THEN
    RAISE EXCEPTION 'Billing phase 1 postflight failed: not every reviewed grant is present';
  END IF;
END;
$$;

COMMIT;
