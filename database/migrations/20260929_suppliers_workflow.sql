BEGIN;

DO $$
DECLARE
  actual_organizations text[];
  rls_enabled boolean;
BEGIN
  IF to_regclass('hms.suppliers') IS NULL THEN
    RAISE EXCEPTION 'Supplier migration precondition failed: hms.suppliers is missing.';
  END IF;
  IF to_regclass('hms.inventory_batches') IS NULL
     OR to_regclass('hms.inventory_items') IS NULL
     OR to_regclass('hms.purchase_orders') IS NULL
     OR to_regclass('hms.goods_receipts') IS NULL
     OR to_regclass('hms.inventory_locations') IS NULL
     OR to_regclass('hms.facilities') IS NULL
     OR to_regclass('hms.app_users') IS NULL THEN
    RAISE EXCEPTION 'Supplier migration precondition failed: an expected related HMS table is missing.';
  END IF;

  SELECT array_agg(name ORDER BY name) INTO actual_organizations FROM hms.organizations;
  IF actual_organizations IS DISTINCT FROM ARRAY[
    'Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B'
  ]::text[] THEN
    RAISE EXCEPTION 'Supplier migration stopped: the verified three-organization baseline changed.';
  END IF;

  SELECT coalesce(bool_or(c.relrowsecurity OR c.relforcerowsecurity), false)
    INTO rls_enabled
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'hms'
    AND c.relname = ANY(ARRAY['suppliers','inventory_batches','purchase_orders','goods_receipts']);
  IF rls_enabled THEN
    RAISE EXCEPTION 'Supplier migration stopped: unexpected RLS state detected; this migration does not alter RLS.';
  END IF;

  IF EXISTS (SELECT 1 FROM hms.suppliers WHERE status NOT IN ('active','inactive')) THEN
    RAISE EXCEPTION 'Supplier migration stopped: an existing Supplier has an unsupported status.';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.suppliers WHERE length(btrim(name)) = 0 OR (code IS NOT NULL AND length(btrim(code)) = 0)) THEN
    RAISE EXCEPTION 'Supplier migration stopped: an existing Supplier has a blank required name or blank code.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.suppliers
    GROUP BY organization_id, lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g'))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Supplier migration stopped: normalized names are duplicated within an organization.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM hms.suppliers WHERE code IS NOT NULL
    GROUP BY organization_id, upper(btrim(code)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Supplier migration stopped: normalized codes are duplicated within an organization.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM hms.purchase_orders po
    JOIN hms.suppliers s ON s.id = po.supplier_id
    WHERE s.organization_id <> po.organization_id
  ) OR EXISTS (
    SELECT 1 FROM hms.inventory_batches b
    JOIN hms.inventory_items i ON i.id = b.item_id
    JOIN hms.suppliers s ON s.id = b.supplier_id
    WHERE s.organization_id <> i.organization_id
  ) OR EXISTS (
    SELECT 1 FROM hms.goods_receipts gr
    JOIN hms.inventory_locations il ON il.id = gr.inventory_location_id
    JOIN hms.facilities f ON f.id = il.facility_id
    JOIN hms.suppliers s ON s.id = gr.supplier_id
    WHERE s.organization_id <> f.organization_id
  ) OR EXISTS (
    SELECT 1 FROM hms.expenses e
    JOIN hms.suppliers s ON s.id = e.supplier_id
    WHERE s.organization_id <> e.organization_id
  ) THEN
    RAISE EXCEPTION 'Supplier migration stopped: existing cross-organization Supplier references need review.';
  END IF;
END;
$$;

ALTER TABLE hms.suppliers
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS updated_by uuid;

CREATE UNIQUE INDEX IF NOT EXISTS suppliers_organization_id_id_supplier_key
  ON hms.suppliers (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_organization_normalized_name_key
  ON hms.suppliers (organization_id, lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')));
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_organization_normalized_code_key
  ON hms.suppliers (organization_id, upper(btrim(code)))
  WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_suppliers_organization_status_name
  ON hms.suppliers (organization_id, status, lower(name), id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.suppliers'::regclass AND conname='suppliers_name_nonblank_check') THEN
    ALTER TABLE hms.suppliers ADD CONSTRAINT suppliers_name_nonblank_check
      CHECK (length(btrim(name)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.suppliers'::regclass AND conname='suppliers_code_nonblank_check') THEN
    ALTER TABLE hms.suppliers ADD CONSTRAINT suppliers_code_nonblank_check
      CHECK (code IS NULL OR length(btrim(code)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.suppliers'::regclass AND conname='suppliers_status_check') THEN
    ALTER TABLE hms.suppliers ADD CONSTRAINT suppliers_status_check
      CHECK (status IN ('active','inactive')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.suppliers'::regclass AND conname='suppliers_created_by_fkey') THEN
    ALTER TABLE hms.suppliers ADD CONSTRAINT suppliers_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES hms.app_users(id) ON DELETE SET NULL NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.suppliers'::regclass AND conname='suppliers_updated_by_fkey') THEN
    ALTER TABLE hms.suppliers ADD CONSTRAINT suppliers_updated_by_fkey
      FOREIGN KEY (updated_by) REFERENCES hms.app_users(id) ON DELETE SET NULL NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_supplier_tenant_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_supplier_tenant_fkey
      FOREIGN KEY (organization_id, supplier_id) REFERENCES hms.suppliers(organization_id, id) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.suppliers VALIDATE CONSTRAINT suppliers_name_nonblank_check;
ALTER TABLE hms.suppliers VALIDATE CONSTRAINT suppliers_code_nonblank_check;
ALTER TABLE hms.suppliers VALIDATE CONSTRAINT suppliers_status_check;
ALTER TABLE hms.suppliers VALIDATE CONSTRAINT suppliers_created_by_fkey;
ALTER TABLE hms.suppliers VALIDATE CONSTRAINT suppliers_updated_by_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_supplier_tenant_fkey;

CREATE OR REPLACE FUNCTION hms.enforce_inventory_batch_supplier_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, hms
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

CREATE OR REPLACE FUNCTION hms.enforce_purchase_order_supplier_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, hms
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

CREATE OR REPLACE FUNCTION hms.enforce_goods_receipt_supplier_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, hms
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
    SELECT organization_id, supplier_id INTO po_organization, po_supplier FROM hms.purchase_orders WHERE id=NEW.purchase_order_id;
    IF po_organization IS NOT NULL AND (po_organization <> receipt_organization OR (NEW.supplier_id IS NOT NULL AND po_supplier <> NEW.supplier_id)) THEN
      RAISE EXCEPTION 'Goods receipt Supplier and organization must match the purchase order.' USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_purchase_order_check';
    END IF;
  END IF;
  IF NEW.supplier_id IS NULL THEN RETURN NEW; END IF;
  SELECT organization_id, status INTO supplier_organization, supplier_status FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF supplier_organization IS NULL THEN RETURN NEW; END IF;
  IF receipt_organization <> supplier_organization THEN
    RAISE EXCEPTION 'Supplier must belong to the goods receipt organization.' USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_tenant_check';
  END IF;
  IF (TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) AND supplier_status <> 'active' THEN
    RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new goods receipts.' USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_active_check';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS suppliers_validate_inventory_batch_supplier ON hms.inventory_batches;
CREATE TRIGGER suppliers_validate_inventory_batch_supplier
  BEFORE INSERT OR UPDATE OF item_id, supplier_id ON hms.inventory_batches
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_inventory_batch_supplier_scope();
DROP TRIGGER IF EXISTS suppliers_validate_purchase_order_supplier ON hms.purchase_orders;
CREATE TRIGGER suppliers_validate_purchase_order_supplier
  BEFORE INSERT OR UPDATE OF organization_id, supplier_id ON hms.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_purchase_order_supplier_scope();
DROP TRIGGER IF EXISTS suppliers_validate_goods_receipt_supplier ON hms.goods_receipts;
CREATE TRIGGER suppliers_validate_goods_receipt_supplier
  BEFORE INSERT OR UPDATE OF inventory_location_id, purchase_order_id, supplier_id ON hms.goods_receipts
  FOR EACH ROW EXECUTE FUNCTION hms.enforce_goods_receipt_supplier_scope();

DROP TRIGGER IF EXISTS suppliers_set_updated_at ON hms.suppliers;
CREATE TRIGGER suppliers_set_updated_at
  BEFORE UPDATE ON hms.suppliers
  FOR EACH ROW EXECUTE FUNCTION hms.set_updated_at();

COMMIT;
