-- Insurance foundation over the existing empty payer, coverage and claims tables.
-- This migration is intentionally forward-only and does not add RLS or remove data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';

DO $$
BEGIN
  IF to_regclass('hms.payers') IS NULL
     OR to_regclass('hms.patient_coverages') IS NULL
     OR to_regclass('hms.claims') IS NULL THEN
    RAISE EXCEPTION 'Insurance migration stopped: expected existing Billing insurance tables are missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='hms' AND c.relname IN ('payers','patient_coverages','claims')
      AND (c.relrowsecurity OR c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'Insurance migration stopped: existing Insurance RLS state changed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.patient_coverages pc
    JOIN hms.patients p ON p.id=pc.patient_id
    JOIN hms.payers py ON py.id=pc.payer_id
    WHERE p.organization_id<>py.organization_id
  ) THEN
    RAISE EXCEPTION 'Insurance migration stopped: a coverage has a patient/payer organization mismatch';
  END IF;

  IF EXISTS (SELECT 1 FROM hms.patient_coverages WHERE valid_to IS NOT NULL AND valid_from IS NOT NULL AND valid_from>valid_to)
     OR EXISTS (SELECT 1 FROM hms.patient_coverages WHERE status NOT IN ('active','inactive','expired','cancelled')) THEN
    RAISE EXCEPTION 'Insurance migration stopped: existing policy dates or statuses require review';
  END IF;

  IF EXISTS (SELECT 1 FROM hms.claims WHERE status NOT IN ('draft','ready','submitted','accepted','rejected','partially_approved','approved','paid','cancelled')) THEN
    RAISE EXCEPTION 'Insurance migration stopped: existing claim statuses require review';
  END IF;

  IF EXISTS (SELECT 1 FROM hms.claims WHERE claimed_amount<0 OR approved_amount<0 OR coalesce(approved_amount,0)>claimed_amount) THEN
    RAISE EXCEPTION 'Insurance migration stopped: existing claim amounts require review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.claims cl
    JOIN hms.patient_coverages pc ON pc.id=cl.coverage_id
    WHERE cl.patient_id<>pc.patient_id
  ) THEN
    RAISE EXCEPTION 'Insurance migration stopped: an existing claim and policy have different patients';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.claims cl
    JOIN hms.patients p ON p.id=cl.patient_id
    JOIN hms.invoices i ON i.id=cl.invoice_id
    WHERE i.patient_id IS DISTINCT FROM cl.patient_id OR i.organization_id<>p.organization_id
  ) THEN
    RAISE EXCEPTION 'Insurance migration stopped: an existing claim and invoice have different patient or organization';
  END IF;
END $$;

ALTER TABLE hms.payers
  ADD COLUMN IF NOT EXISTS provider_code text,
  ADD COLUMN IF NOT EXISTS contact_person text,
  ADD COLUMN IF NOT EXISTS payer_identifier text,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE hms.patient_coverages
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES hms.organizations(id),
  ADD COLUMN IF NOT EXISTS group_number text,
  ADD COLUMN IF NOT EXISTS subscriber_name text,
  ADD COLUMN IF NOT EXISTS subscriber_relationship text,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'primary',
  ADD COLUMN IF NOT EXISTS coverage_type text,
  ADD COLUMN IF NOT EXISTS copay_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS deductible_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS coinsurance_percent numeric(5,2),
  ADD COLUMN IF NOT EXISTS annual_limit numeric(14,2),
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.patient_coverages pc SET organization_id=p.organization_id
FROM hms.patients p WHERE p.id=pc.patient_id AND pc.organization_id IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.patient_coverages WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Insurance migration stopped: a policy could not resolve its organization';
  END IF;
END $$;

ALTER TABLE hms.patient_coverages ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE hms.claims
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES hms.organizations(id),
  ADD COLUMN IF NOT EXISTS claim_date date NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS submitted_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS rejected_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS updated_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS accepted_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS approved_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS rejected_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_reason text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.claims cl SET organization_id=p.organization_id
FROM hms.patients p WHERE p.id=cl.patient_id AND cl.organization_id IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM hms.claims WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Insurance migration stopped: a claim could not resolve its organization';
  END IF;
END $$;

ALTER TABLE hms.claims ALTER COLUMN organization_id SET NOT NULL;

-- Same-tenant unique keys used by Insurance relationship constraints.
CREATE UNIQUE INDEX IF NOT EXISTS payers_org_id_insurance_key ON hms.payers(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS patient_coverages_org_id_insurance_key ON hms.patient_coverages(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS patient_coverages_org_patient_id_insurance_key ON hms.patient_coverages(organization_id,patient_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS claims_org_id_insurance_key ON hms.claims(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS claims_org_id_invoice_insurance_key ON hms.claims(organization_id,id,invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_org_patient_id_insurance_key ON hms.invoices(organization_id,patient_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_items_org_id_insurance_key ON hms.invoice_items(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_items_org_invoice_id_insurance_key ON hms.invoice_items(organization_id,invoice_id,id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_payer_org_fk') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_payer_org_fk
      FOREIGN KEY (organization_id,payer_id) REFERENCES hms.payers(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_patient_org_fk') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_patient_org_fk
      FOREIGN KEY (organization_id,patient_id) REFERENCES hms.patients(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_patient_org_fk') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_patient_org_fk
      FOREIGN KEY (organization_id,patient_id) REFERENCES hms.patients(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_coverage_patient_org_fk') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_coverage_patient_org_fk
      FOREIGN KEY (organization_id,patient_id,coverage_id) REFERENCES hms.patient_coverages(organization_id,patient_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_invoice_patient_org_fk') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_invoice_patient_org_fk
      FOREIGN KEY (organization_id,patient_id,invoice_id) REFERENCES hms.invoices(organization_id,patient_id,id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS hms.insurance_number_sequences (
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  document_type text NOT NULL CHECK (document_type='claim'),
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value>0),
  PRIMARY KEY (organization_id, document_type)
);

CREATE TABLE IF NOT EXISTS hms.insurance_eligibility_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  coverage_id uuid NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('unknown','pending','eligible','ineligible','expired')),
  source text NOT NULL DEFAULT 'manual' CHECK (source='manual'),
  checked_by_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  reference_number text,
  notes text,
  effective_from date,
  effective_to date,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_eligibility_dates_check CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_from<=effective_to),
  CONSTRAINT insurance_eligibility_coverage_org_fk FOREIGN KEY (organization_id,coverage_id)
    REFERENCES hms.patient_coverages(organization_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS hms.insurance_claim_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  claim_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  invoice_item_id uuid,
  encounter_charge_id uuid,
  service_date date,
  description text NOT NULL,
  quantity numeric(12,3) NOT NULL DEFAULT 1 CHECK (quantity>0),
  billed_amount numeric(14,2) NOT NULL CHECK (billed_amount>=0),
  submitted_amount numeric(14,2) NOT NULL CHECK (submitted_amount>=0),
  approved_amount numeric(14,2),
  patient_responsibility_amount numeric(14,2),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','accepted','rejected','partially_approved','approved','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_claim_item_source_check CHECK (invoice_item_id IS NOT NULL OR encounter_charge_id IS NOT NULL),
  CONSTRAINT insurance_claim_item_approved_check CHECK (approved_amount IS NULL OR (approved_amount>=0 AND approved_amount<=submitted_amount)),
  CONSTRAINT insurance_claim_item_responsibility_check CHECK (patient_responsibility_amount IS NULL OR (patient_responsibility_amount>=0 AND patient_responsibility_amount<=billed_amount)),
  CONSTRAINT insurance_claim_item_claim_invoice_fk FOREIGN KEY (organization_id,claim_id,invoice_id)
    REFERENCES hms.claims(organization_id,id,invoice_id) ON DELETE RESTRICT,
  CONSTRAINT insurance_claim_item_invoice_item_org_fk FOREIGN KEY (organization_id,invoice_id,invoice_item_id)
    REFERENCES hms.invoice_items(organization_id,invoice_id,id) ON DELETE RESTRICT,
  CONSTRAINT insurance_claim_item_charge_org_fk FOREIGN KEY (organization_id,encounter_charge_id)
    REFERENCES hms.encounter_charges(organization_id,id) ON DELETE RESTRICT
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_payer_org_fk') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_payer_org_fk
      FOREIGN KEY (organization_id,payer_id) REFERENCES hms.payers(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_coverage_org_fk') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_coverage_org_fk
      FOREIGN KEY (organization_id,coverage_id) REFERENCES hms.patient_coverages(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_invoice_org_fk') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_invoice_org_fk
      FOREIGN KEY (organization_id,invoice_id) REFERENCES hms.invoices(organization_id,id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payers_code_nonempty_check') THEN
    ALTER TABLE hms.payers ADD CONSTRAINT payers_code_nonempty_check CHECK (provider_code IS NULL OR length(btrim(provider_code))>0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_status_check') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_status_check
      CHECK (status IN ('active','inactive','expired','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_dates_check') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_dates_check
      CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_from<=valid_to);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_priority_check') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_priority_check CHECK (priority IN ('primary','secondary','tertiary'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patient_coverages_percent_check') THEN
    ALTER TABLE hms.patient_coverages ADD CONSTRAINT patient_coverages_percent_check
      CHECK ((coverage_percent IS NULL OR coverage_percent BETWEEN 0 AND 100)
         AND (coinsurance_percent IS NULL OR coinsurance_percent BETWEEN 0 AND 100)
         AND (copay_amount IS NULL OR copay_amount>=0)
         AND (deductible_amount IS NULL OR deductible_amount>=0)
         AND (annual_limit IS NULL OR annual_limit>=0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_status_check') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_status_check
      CHECK (status IN ('draft','ready','submitted','accepted','rejected','partially_approved','approved','paid','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='claims_amounts_check') THEN
    ALTER TABLE hms.claims ADD CONSTRAINT claims_amounts_check CHECK (
      claimed_amount>=0 AND (approved_amount IS NULL OR approved_amount>=0)
      AND (submitted_amount IS NULL OR submitted_amount>=0)
      AND (rejected_amount IS NULL OR rejected_amount>=0)
      AND coalesce(approved_amount,0)+coalesce(rejected_amount,0)<=claimed_amount
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_payers_org_provider_code
  ON hms.payers (organization_id,lower(provider_code)) WHERE provider_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_payers_org_active_name
  ON hms.payers (organization_id,lower(btrim(name))) WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS ux_claims_org_claim_number
  ON hms.claims (organization_id,claim_number) WHERE claim_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_claims_org_coverage_invoice_active
  ON hms.claims (organization_id,coverage_id,invoice_id) WHERE status<>'cancelled';
-- The invoice item primary key is globally unique already. This tenant key allows
-- Insurance claim lines to enforce the invoice item's organization as well.
CREATE INDEX IF NOT EXISTS idx_patient_coverages_org_patient_status
  ON hms.patient_coverages (organization_id,patient_id,status,valid_from DESC);
CREATE INDEX IF NOT EXISTS idx_patient_coverages_org_provider
  ON hms.patient_coverages (organization_id,payer_id,status);
CREATE INDEX IF NOT EXISTS idx_insurance_eligibility_org_policy_time
  ON hms.insurance_eligibility_checks (organization_id,coverage_id,checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_org_status_date
  ON hms.claims (organization_id,status,claim_date DESC);
CREATE INDEX IF NOT EXISTS idx_claims_org_patient_date
  ON hms.claims (organization_id,patient_id,claim_date DESC);
CREATE INDEX IF NOT EXISTS idx_insurance_claim_items_org_claim
  ON hms.insurance_claim_items (organization_id,claim_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_insurance_claim_item_invoice_item
  ON hms.insurance_claim_items (organization_id,claim_id,invoice_item_id) WHERE invoice_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_insurance_claim_item_charge
  ON hms.insurance_claim_items (organization_id,claim_id,encounter_charge_id) WHERE encounter_charge_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.payers'::regclass AND tgname='trg_payers_updated_at' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_payers_updated_at BEFORE UPDATE ON hms.payers
    FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.patient_coverages'::regclass AND tgname='trg_patient_coverages_updated_at' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_patient_coverages_updated_at BEFORE UPDATE ON hms.patient_coverages
    FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hms.claims'::regclass AND tgname='trg_claims_updated_at' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_claims_updated_at BEFORE UPDATE ON hms.claims
    FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();
  END IF;
END $$;

COMMIT;
