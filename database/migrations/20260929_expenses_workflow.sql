-- Additive operating Expenses workflow on the existing hms.expenses table.
-- Apply only after the main HMS project and read-only preflight are verified.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
DECLARE
  org_count integer;
  expense_rows bigint;
  invalid_constraints integer;
  expense_rls boolean;
  amount_precision integer;
  amount_scale integer;
BEGIN
  SELECT count(*) INTO org_count FROM hms.organizations
  WHERE name IN ('Hargeisa Group Hospital','Test Hospital','Test Hospital B');
  IF org_count <> 3 OR (SELECT count(*) FROM hms.organizations) <> 3 THEN
    RAISE EXCEPTION 'Expenses migration stopped: organization inventory changed';
  END IF;

  SELECT count(*) INTO expense_rows FROM hms.expenses;
  IF expense_rows <> 0 THEN
    RAISE EXCEPTION 'Expenses migration stopped: existing Expense rows require renewed review';
  END IF;

  SELECT count(*) INTO invalid_constraints
  FROM pg_constraint
  WHERE conrelid='hms.expenses'::regclass AND NOT convalidated;
  IF invalid_constraints <> 0 THEN
    RAISE EXCEPTION 'Expenses migration stopped: an existing Expense constraint is unvalidated';
  END IF;

  SELECT relrowsecurity OR relforcerowsecurity INTO expense_rls
  FROM pg_class WHERE oid='hms.expenses'::regclass;
  IF expense_rls THEN
    RAISE EXCEPTION 'Expenses migration stopped: Expense RLS state changed';
  END IF;

  SELECT numeric_precision,numeric_scale INTO amount_precision,amount_scale
  FROM information_schema.columns
  WHERE table_schema='hms' AND table_name='expenses' AND column_name='amount';
  IF amount_precision <> 14 OR amount_scale <> 2 THEN
    RAISE EXCEPTION 'Expenses migration stopped: expected amount precision numeric(14,2)';
  END IF;

  IF to_regclass('hms.expense_number_sequences') IS NOT NULL
     OR to_regclass('hms.expense_events') IS NOT NULL THEN
    RAISE EXCEPTION 'Expenses migration stopped: an unexpected Expenses support table exists';
  END IF;
END;
$$;

-- Composite unique keys allow tenant-preserving references without RLS.
CREATE UNIQUE INDEX IF NOT EXISTS facilities_organization_id_id_expenses_key
  ON hms.facilities (organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS departments_facility_id_id_expenses_key
  ON hms.departments (facility_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_organization_id_id_expenses_key
  ON hms.suppliers (organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS expenses_organization_id_id_expenses_key
  ON hms.expenses (organization_id,id);

ALTER TABLE hms.expenses
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS paid_by uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_via text,
  ADD COLUMN IF NOT EXISTS paid_reference text,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES hms.app_users(id),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS corrected_from_expense_id uuid,
  ADD COLUMN IF NOT EXISTS correction_reason text;

ALTER TABLE hms.expenses
  ALTER COLUMN expense_number SET NOT NULL,
  ALTER COLUMN created_by SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'draft',
  ALTER COLUMN currency SET DEFAULT 'USD';

CREATE TABLE hms.expense_number_sequences (
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  document_year integer NOT NULL CHECK (document_year BETWEEN 2000 AND 9999),
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value > 0),
  PRIMARY KEY (organization_id,document_year)
);

CREATE TABLE hms.expense_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  expense_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'created','updated','submitted','approved','rejected','cancelled',
    'paid','voided','corrected'
  )),
  actor_user_id uuid NOT NULL REFERENCES hms.app_users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  reason text,
  old_values jsonb,
  new_values jsonb,
  related_expense_id uuid,
  request_id text,
  CONSTRAINT expense_events_expense_tenant_fkey
    FOREIGN KEY (organization_id,expense_id)
    REFERENCES hms.expenses (organization_id,id),
  CONSTRAINT expense_events_related_tenant_fkey
    FOREIGN KEY (organization_id,related_expense_id)
    REFERENCES hms.expenses (organization_id,id)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_expense_number_nonempty_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_expense_number_nonempty_check
      CHECK (length(btrim(expense_number)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_category_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_category_check
      CHECK (category IN ('Utilities','Rent','Supplies','Maintenance','Transport','Equipment','Services','Other')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_amount_nonnegative_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_amount_nonnegative_check CHECK (amount >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_currency_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_currency_check CHECK (currency::text ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_payment_method_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_payment_method_check
      CHECK (payment_method IS NULL OR payment_method IN ('CASH','BANK_TRANSFER','MOBILE_MONEY','CARD','OTHER')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_paid_via_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_paid_via_check
      CHECK (paid_via IS NULL OR paid_via IN ('CASH','BANK_TRANSFER','MOBILE_MONEY','CARD','OTHER')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_status_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_status_check
      CHECK (status IN ('draft','submitted','approved','rejected','cancelled','paid','voided')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_department_requires_facility_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_department_requires_facility_check
      CHECK (department_id IS NULL OR facility_id IS NOT NULL) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_actor_timestamp_pairs_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_actor_timestamp_pairs_check CHECK (
      (submitted_by IS NULL) = (submitted_at IS NULL)
      AND (approved_by IS NULL) = (approved_at IS NULL)
      AND (rejected_by IS NULL) = (rejected_at IS NULL)
      AND (cancelled_by IS NULL) = (cancelled_at IS NULL)
      AND (paid_by IS NULL) = (paid_at IS NULL)
      AND (voided_by IS NULL) = (voided_at IS NULL)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_workflow_state_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_workflow_state_check CHECK (
      (status='draft' AND submitted_at IS NULL AND approved_at IS NULL AND rejected_at IS NULL AND cancelled_at IS NULL AND paid_at IS NULL AND voided_at IS NULL)
      OR
      (status='submitted' AND submitted_by IS NOT NULL AND approved_by IS NULL AND rejected_by IS NULL AND cancelled_by IS NULL AND paid_by IS NULL AND voided_by IS NULL)
      OR
      (status='approved' AND submitted_by IS NOT NULL AND approved_by IS NOT NULL AND rejected_by IS NULL AND cancelled_by IS NULL AND paid_by IS NULL AND voided_by IS NULL)
      OR
      (status='rejected' AND submitted_by IS NOT NULL AND rejected_by IS NOT NULL AND length(btrim(coalesce(rejection_reason,''))) > 0 AND approved_by IS NULL AND cancelled_by IS NULL AND paid_by IS NULL AND voided_by IS NULL)
      OR
      (status='cancelled' AND cancelled_by IS NOT NULL AND length(btrim(coalesce(cancellation_reason,''))) > 0 AND approved_by IS NULL AND rejected_by IS NULL AND paid_by IS NULL AND voided_by IS NULL)
      OR
      (status='paid' AND submitted_by IS NOT NULL AND approved_by IS NOT NULL AND paid_by IS NOT NULL AND paid_via IS NOT NULL AND rejected_by IS NULL AND cancelled_by IS NULL AND voided_by IS NULL)
      OR
      (status='voided' AND submitted_by IS NOT NULL AND approved_by IS NOT NULL AND voided_by IS NOT NULL AND length(btrim(coalesce(void_reason,''))) > 0 AND rejected_by IS NULL AND cancelled_by IS NULL)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_reason_state_check') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_reason_state_check CHECK (
      ((status='rejected' AND length(btrim(coalesce(rejection_reason,''))) > 0) OR (status<>'rejected' AND rejection_reason IS NULL))
      AND ((status='cancelled' AND length(btrim(coalesce(cancellation_reason,''))) > 0) OR (status<>'cancelled' AND cancellation_reason IS NULL))
      AND ((status='voided' AND length(btrim(coalesce(void_reason,''))) > 0) OR (status<>'voided' AND void_reason IS NULL))
      AND ((paid_at IS NULL) = (paid_via IS NULL))
      AND (paid_at IS NOT NULL OR paid_reference IS NULL)
      AND ((corrected_from_expense_id IS NULL) = (correction_reason IS NULL))
      AND (corrected_from_expense_id IS NULL OR status='draft')
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_facility_tenant_fkey') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_facility_tenant_fkey
      FOREIGN KEY (organization_id,facility_id) REFERENCES hms.facilities (organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_department_facility_fkey') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_department_facility_fkey
      FOREIGN KEY (facility_id,department_id) REFERENCES hms.departments (facility_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_supplier_tenant_fkey') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_supplier_tenant_fkey
      FOREIGN KEY (organization_id,supplier_id) REFERENCES hms.suppliers (organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname='expenses_correction_tenant_fkey') THEN
    ALTER TABLE hms.expenses ADD CONSTRAINT expenses_correction_tenant_fkey
      FOREIGN KEY (organization_id,corrected_from_expense_id) REFERENCES hms.expenses (organization_id,id) NOT VALID;
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS expenses_organization_expense_number_key
  ON hms.expenses (organization_id,expense_number);
CREATE INDEX IF NOT EXISTS idx_expenses_org_date
  ON hms.expenses (organization_id,expense_date DESC,id DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_org_status_date
  ON hms.expenses (organization_id,status,expense_date DESC,id DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_org_category_date
  ON hms.expenses (organization_id,category,expense_date DESC,id DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_org_supplier_date
  ON hms.expenses (organization_id,supplier_id,expense_date DESC,id DESC)
  WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_org_department_date
  ON hms.expenses (organization_id,department_id,expense_date DESC,id DESC)
  WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expense_events_org_expense_time
  ON hms.expense_events (organization_id,expense_id,occurred_at DESC,id DESC);

ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_expense_number_nonempty_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_category_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_amount_nonnegative_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_currency_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_payment_method_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_paid_via_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_status_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_department_requires_facility_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_actor_timestamp_pairs_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_workflow_state_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_reason_state_check;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_facility_tenant_fkey;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_department_facility_fkey;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_supplier_tenant_fkey;
ALTER TABLE hms.expenses VALIDATE CONSTRAINT expenses_correction_tenant_fkey;

CREATE OR REPLACE FUNCTION hms.guard_expense_workflow()
RETURNS trigger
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

CREATE OR REPLACE FUNCTION hms.prevent_expense_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Expense history events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_expenses_guard_workflow ON hms.expenses;
CREATE TRIGGER trg_expenses_guard_workflow
BEFORE UPDATE OR DELETE ON hms.expenses
FOR EACH ROW EXECUTE FUNCTION hms.guard_expense_workflow();
DROP TRIGGER IF EXISTS trg_expense_events_immutable ON hms.expense_events;
CREATE TRIGGER trg_expense_events_immutable
BEFORE UPDATE OR DELETE ON hms.expense_events
FOR EACH ROW EXECUTE FUNCTION hms.prevent_expense_event_mutation();

COMMIT;
