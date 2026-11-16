BEGIN;

-- This forward-only migration extends the five existing Procurement tables.
-- It is intentionally guarded: any existing Procurement business rows need a
-- reviewed data migration rather than implicit conversion by this script.
DO $$
DECLARE
  actual_organizations text[];
  procurement_rows bigint;
  rls_enabled boolean;
BEGIN
  SELECT array_agg(name ORDER BY name) INTO actual_organizations FROM hms.organizations;
  IF actual_organizations IS DISTINCT FROM ARRAY[
    'Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B'
  ]::text[] THEN
    RAISE EXCEPTION 'Procurement migration stopped: the verified organization baseline changed.';
  END IF;
  IF to_regclass('hms.suppliers') IS NULL OR to_regclass('hms.purchase_orders') IS NULL
     OR to_regclass('hms.purchase_order_items') IS NULL OR to_regclass('hms.goods_receipts') IS NULL
     OR to_regclass('hms.goods_receipt_items') IS NULL OR to_regclass('hms.inventory_items') IS NULL
     OR to_regclass('hms.inventory_locations') IS NULL OR to_regclass('hms.stock_balances') IS NULL
     OR to_regclass('hms.stock_transactions') IS NULL OR to_regclass('hms.inventory_batches') IS NULL THEN
    RAISE EXCEPTION 'Procurement migration stopped: an existing Procurement or Inventory table is missing.';
  END IF;
  SELECT (SELECT count(*) FROM hms.purchase_orders)
       + (SELECT count(*) FROM hms.purchase_order_items)
       + (SELECT count(*) FROM hms.goods_receipts)
       + (SELECT count(*) FROM hms.goods_receipt_items)
    INTO procurement_rows;
  IF procurement_rows <> 0 THEN
    RAISE EXCEPTION 'Procurement migration stopped: existing Purchase Order or receipt rows require a reviewed migration.';
  END IF;
  SELECT coalesce(bool_or(c.relrowsecurity OR c.relforcerowsecurity), false) INTO rls_enabled
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='hms' AND c.relname=ANY(ARRAY[
    'purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items',
    'inventory_items','inventory_locations','stock_balances','stock_transactions'
  ]);
  IF rls_enabled THEN
    RAISE EXCEPTION 'Procurement migration stopped: unexpected RLS was found; this migration does not alter RLS.';
  END IF;
END;
$$;

-- Organization-scoped, concurrency-safe human-readable document numbering.
CREATE TABLE IF NOT EXISTS hms.procurement_document_counters (
  organization_id uuid NOT NULL REFERENCES hms.organizations(id),
  document_type text NOT NULL CHECK (document_type IN ('PO','GR')),
  period text NOT NULL CHECK (period ~ '^[0-9]{6}$'),
  last_value bigint NOT NULL CHECK (last_value > 0),
  PRIMARY KEY (organization_id, document_type, period)
);

CREATE OR REPLACE FUNCTION hms.next_procurement_document_number(p_organization_id uuid, p_document_type text)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, hms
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

ALTER TABLE hms.purchase_orders
  ADD COLUMN IF NOT EXISTS department_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE hms.purchase_orders ALTER COLUMN facility_id SET NOT NULL;
ALTER TABLE hms.purchase_orders ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE hms.purchase_orders ALTER COLUMN ordered_at SET NOT NULL;

ALTER TABLE hms.purchase_order_items
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS quantity_received numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS item_code_snapshot text,
  ADD COLUMN IF NOT EXISTS item_name_snapshot text,
  ADD COLUMN IF NOT EXISTS unit_snapshot text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE hms.purchase_order_items
  ALTER COLUMN organization_id SET NOT NULL,
  ALTER COLUMN item_code_snapshot SET NOT NULL,
  ALTER COLUMN item_name_snapshot SET NOT NULL,
  ALTER COLUMN unit_snapshot SET NOT NULL;

ALTER TABLE hms.goods_receipts
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS posted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS posted_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE hms.goods_receipts gr
SET organization_id=f.organization_id
FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id
WHERE il.id=gr.inventory_location_id AND gr.organization_id IS NULL;

ALTER TABLE hms.goods_receipts ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.goods_receipts ALTER COLUMN purchase_order_id SET NOT NULL;
ALTER TABLE hms.goods_receipts ALTER COLUMN supplier_id SET NOT NULL;
ALTER TABLE hms.goods_receipts ALTER COLUMN received_by_user_id SET NOT NULL;

ALTER TABLE hms.goods_receipt_items
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS purchase_order_item_id uuid,
  ADD COLUMN IF NOT EXISTS batch_number text,
  ADD COLUMN IF NOT EXISTS lot_number text,
  ADD COLUMN IF NOT EXISTS manufactured_date date,
  ADD COLUMN IF NOT EXISTS expiry_date date;

UPDATE hms.goods_receipt_items gri
SET organization_id=gr.organization_id
FROM hms.goods_receipts gr
WHERE gr.id=gri.goods_receipt_id AND gri.organization_id IS NULL;

ALTER TABLE hms.goods_receipt_items ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE hms.goods_receipt_items ALTER COLUMN purchase_order_item_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS facilities_organization_id_id_procurement_key
  ON hms.facilities(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS departments_facility_id_id_procurement_key
  ON hms.departments(facility_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_organization_id_id_procurement_key
  ON hms.inventory_items(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_organization_id_id_procurement_key
  ON hms.purchase_orders(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_order_items_organization_id_id_procurement_key
  ON hms.purchase_order_items(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS goods_receipts_organization_id_id_procurement_key
  ON hms.goods_receipts(organization_id,id);

CREATE UNIQUE INDEX IF NOT EXISTS purchase_order_items_order_item_key
  ON hms.purchase_order_items(purchase_order_id,item_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_status_ordered
  ON hms.purchase_orders(organization_id,status,ordered_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_supplier_ordered
  ON hms.purchase_orders(organization_id,supplier_id,ordered_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_org_order
  ON hms.purchase_order_items(organization_id,purchase_order_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS goods_receipts_org_number_key
  ON hms.goods_receipts(organization_id,receipt_number);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_org_status_received
  ON hms.goods_receipts(organization_id,status,received_at DESC,id);
CREATE UNIQUE INDEX IF NOT EXISTS goods_receipt_items_receipt_po_item_key
  ON hms.goods_receipt_items(goods_receipt_id,purchase_order_item_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_items_org_po_item
  ON hms.goods_receipt_items(organization_id,purchase_order_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS stock_transactions_procurement_receipt_item_key
  ON hms.stock_transactions(reference_type,reference_id)
  WHERE reference_type='procurement_receipt_item' AND reference_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_facility_tenant_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_facility_tenant_fkey
      FOREIGN KEY(organization_id,facility_id) REFERENCES hms.facilities(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_department_facility_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_department_facility_fkey
      FOREIGN KEY(facility_id,department_id) REFERENCES hms.departments(facility_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_submitted_actor_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_submitted_actor_fkey FOREIGN KEY(submitted_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_rejected_actor_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_rejected_actor_fkey FOREIGN KEY(rejected_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_cancelled_actor_fkey') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_cancelled_actor_fkey FOREIGN KEY(cancelled_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_status_check') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_status_check
      CHECK(status IN ('draft','submitted','approved','partially_received','received','rejected','cancelled')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_currency_check') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_currency_check CHECK(currency ~ '^[A-Z]{3}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_orders'::regclass AND conname='purchase_orders_totals_nonnegative_check') THEN
    ALTER TABLE hms.purchase_orders ADD CONSTRAINT purchase_orders_totals_nonnegative_check
      CHECK(subtotal>=0 AND discount_amount>=0 AND tax_amount>=0 AND total_amount>=0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_order_items'::regclass AND conname='purchase_order_items_org_order_fkey') THEN
    ALTER TABLE hms.purchase_order_items ADD CONSTRAINT purchase_order_items_org_order_fkey
      FOREIGN KEY(organization_id,purchase_order_id) REFERENCES hms.purchase_orders(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_order_items'::regclass AND conname='purchase_order_items_org_item_fkey') THEN
    ALTER TABLE hms.purchase_order_items ADD CONSTRAINT purchase_order_items_org_item_fkey
      FOREIGN KEY(organization_id,item_id) REFERENCES hms.inventory_items(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.purchase_order_items'::regclass AND conname='purchase_order_items_amounts_check') THEN
    ALTER TABLE hms.purchase_order_items ADD CONSTRAINT purchase_order_items_amounts_check
      CHECK(quantity>0 AND quantity_received>=0 AND quantity_received<=quantity
        AND unit_cost>=0 AND discount_amount>=0 AND tax_amount>=0 AND line_total>=0
        AND discount_amount<=round(quantity*unit_cost,2)
        AND quantity=round(quantity,3) AND unit_cost=round(unit_cost,2)
        AND discount_amount=round(discount_amount,2) AND tax_amount=round(tax_amount,2)
        AND line_total=round(line_total,2)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_org_po_fkey') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_org_po_fkey
      FOREIGN KEY(organization_id,purchase_order_id) REFERENCES hms.purchase_orders(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_org_supplier_fkey') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_org_supplier_fkey
      FOREIGN KEY(organization_id,supplier_id) REFERENCES hms.suppliers(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_created_actor_fkey') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_created_actor_fkey FOREIGN KEY(created_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_posted_actor_fkey') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_posted_actor_fkey FOREIGN KEY(posted_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_cancelled_actor_fkey') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_cancelled_actor_fkey FOREIGN KEY(cancelled_by_user_id) REFERENCES hms.app_users(id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipts'::regclass AND conname='goods_receipts_status_check') THEN
    ALTER TABLE hms.goods_receipts ADD CONSTRAINT goods_receipts_status_check CHECK(status IN ('draft','posted','cancelled')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipt_items'::regclass AND conname='goods_receipt_items_receipt_tenant_fkey') THEN
    ALTER TABLE hms.goods_receipt_items ADD CONSTRAINT goods_receipt_items_receipt_tenant_fkey
      FOREIGN KEY(organization_id,goods_receipt_id) REFERENCES hms.goods_receipts(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipt_items'::regclass AND conname='goods_receipt_items_po_item_tenant_fkey') THEN
    ALTER TABLE hms.goods_receipt_items ADD CONSTRAINT goods_receipt_items_po_item_tenant_fkey
      FOREIGN KEY(organization_id,purchase_order_item_id) REFERENCES hms.purchase_order_items(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipt_items'::regclass AND conname='goods_receipt_items_item_tenant_fkey') THEN
    ALTER TABLE hms.goods_receipt_items ADD CONSTRAINT goods_receipt_items_item_tenant_fkey
      FOREIGN KEY(organization_id,item_id) REFERENCES hms.inventory_items(organization_id,id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hms.goods_receipt_items'::regclass AND conname='goods_receipt_items_quantity_check') THEN
    ALTER TABLE hms.goods_receipt_items ADD CONSTRAINT goods_receipt_items_quantity_check
      CHECK(quantity_received>=0 AND quantity_rejected>=0 AND quantity_received+quantity_rejected>0
        AND (quantity_rejected=0 OR length(btrim(coalesce(rejection_reason,'')))>0)
        AND quantity_received=round(quantity_received,3) AND quantity_rejected=round(quantity_rejected,3)
        AND (unit_cost IS NULL OR (unit_cost>=0 AND unit_cost=round(unit_cost,2)))) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_facility_tenant_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_department_facility_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_submitted_actor_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_rejected_actor_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_cancelled_actor_fkey;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_status_check;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_currency_check;
ALTER TABLE hms.purchase_orders VALIDATE CONSTRAINT purchase_orders_totals_nonnegative_check;
ALTER TABLE hms.purchase_order_items VALIDATE CONSTRAINT purchase_order_items_org_order_fkey;
ALTER TABLE hms.purchase_order_items VALIDATE CONSTRAINT purchase_order_items_org_item_fkey;
ALTER TABLE hms.purchase_order_items VALIDATE CONSTRAINT purchase_order_items_amounts_check;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_org_po_fkey;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_org_supplier_fkey;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_created_actor_fkey;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_posted_actor_fkey;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_cancelled_actor_fkey;
ALTER TABLE hms.goods_receipts VALIDATE CONSTRAINT goods_receipts_status_check;
ALTER TABLE hms.goods_receipt_items VALIDATE CONSTRAINT goods_receipt_items_receipt_tenant_fkey;
ALTER TABLE hms.goods_receipt_items VALIDATE CONSTRAINT goods_receipt_items_po_item_tenant_fkey;
ALTER TABLE hms.goods_receipt_items VALIDATE CONSTRAINT goods_receipt_items_item_tenant_fkey;
ALTER TABLE hms.goods_receipt_items VALIDATE CONSTRAINT goods_receipt_items_quantity_check;

CREATE OR REPLACE FUNCTION hms.procurement_validate_purchase_order()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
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

CREATE OR REPLACE FUNCTION hms.procurement_validate_purchase_order_item()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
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

CREATE OR REPLACE FUNCTION hms.procurement_recalculate_purchase_order()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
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

CREATE OR REPLACE FUNCTION hms.procurement_validate_goods_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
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

CREATE OR REPLACE FUNCTION hms.procurement_validate_goods_receipt_item()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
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

CREATE OR REPLACE FUNCTION hms.procurement_set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,hms AS $$
BEGIN NEW.updated_at:=now(); RETURN NEW; END; $$;

DROP TRIGGER IF EXISTS procurement_purchase_order_validate ON hms.purchase_orders;
CREATE TRIGGER procurement_purchase_order_validate BEFORE INSERT OR UPDATE OR DELETE ON hms.purchase_orders
FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_purchase_order();
DROP TRIGGER IF EXISTS procurement_purchase_order_item_validate ON hms.purchase_order_items;
CREATE TRIGGER procurement_purchase_order_item_validate BEFORE INSERT OR UPDATE OR DELETE ON hms.purchase_order_items
FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_purchase_order_item();
DROP TRIGGER IF EXISTS procurement_purchase_order_item_totals ON hms.purchase_order_items;
CREATE TRIGGER procurement_purchase_order_item_totals AFTER INSERT OR UPDATE OR DELETE ON hms.purchase_order_items
FOR EACH ROW EXECUTE FUNCTION hms.procurement_recalculate_purchase_order();
DROP TRIGGER IF EXISTS procurement_goods_receipt_validate ON hms.goods_receipts;
CREATE TRIGGER procurement_goods_receipt_validate BEFORE INSERT OR UPDATE OR DELETE ON hms.goods_receipts
FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_goods_receipt();
DROP TRIGGER IF EXISTS procurement_goods_receipt_item_validate ON hms.goods_receipt_items;
CREATE TRIGGER procurement_goods_receipt_item_validate BEFORE INSERT OR UPDATE OR DELETE ON hms.goods_receipt_items
FOR EACH ROW EXECUTE FUNCTION hms.procurement_validate_goods_receipt_item();
DROP TRIGGER IF EXISTS procurement_purchase_orders_updated_at ON hms.purchase_orders;
CREATE TRIGGER procurement_purchase_orders_updated_at BEFORE UPDATE ON hms.purchase_orders
FOR EACH ROW EXECUTE FUNCTION hms.procurement_set_updated_at();
DROP TRIGGER IF EXISTS procurement_goods_receipts_updated_at ON hms.goods_receipts;
CREATE TRIGGER procurement_goods_receipts_updated_at BEFORE UPDATE ON hms.goods_receipts
FOR EACH ROW EXECUTE FUNCTION hms.procurement_set_updated_at();

COMMIT;
