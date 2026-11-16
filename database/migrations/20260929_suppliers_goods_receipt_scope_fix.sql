BEGIN;

DO $$
DECLARE
  actual_organizations text[];
BEGIN
  SELECT array_agg(name ORDER BY name) INTO actual_organizations FROM hms.organizations;
  IF actual_organizations IS DISTINCT FROM ARRAY[
    'Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B'
  ]::text[] THEN
    RAISE EXCEPTION 'Supplier receipt scope fix stopped: the verified organization baseline changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM hms.goods_receipts gr
    JOIN hms.inventory_locations il ON il.id=gr.inventory_location_id
    JOIN hms.facilities f ON f.id=il.facility_id
    JOIN hms.purchase_orders po ON po.id=gr.purchase_order_id
    WHERE f.organization_id<>po.organization_id
       OR (gr.supplier_id IS NOT NULL AND gr.supplier_id<>po.supplier_id)) THEN
    RAISE EXCEPTION 'Supplier receipt scope fix stopped: existing receipt/order relationships need review.';
  END IF;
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
    SELECT organization_id, supplier_id INTO po_organization, po_supplier
    FROM hms.purchase_orders WHERE id=NEW.purchase_order_id;
    IF po_organization IS NOT NULL AND (
      po_organization <> receipt_organization
      OR (NEW.supplier_id IS NOT NULL AND po_supplier <> NEW.supplier_id)
    ) THEN
      RAISE EXCEPTION 'Goods receipt Supplier and organization must match the purchase order.'
        USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_purchase_order_check';
    END IF;
  END IF;
  IF NEW.supplier_id IS NULL THEN RETURN NEW; END IF;
  SELECT organization_id, status INTO supplier_organization, supplier_status
  FROM hms.suppliers WHERE id=NEW.supplier_id;
  IF supplier_organization IS NULL THEN RETURN NEW; END IF;
  IF receipt_organization <> supplier_organization THEN
    RAISE EXCEPTION 'Supplier must belong to the goods receipt organization.'
      USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_tenant_check';
  END IF;
  IF (TG_OP='INSERT' OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) AND supplier_status <> 'active' THEN
    RAISE EXCEPTION 'Inactive suppliers cannot be assigned to new goods receipts.'
      USING ERRCODE='23514', CONSTRAINT='goods_receipts_supplier_active_check';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
