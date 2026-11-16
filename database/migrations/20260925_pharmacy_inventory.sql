BEGIN;

-- The live inventory tables are currently empty. Add database guards for the
-- approved business values and quantities before adding application services.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_item_type_check' AND conrelid = 'hms.inventory_items'::regclass) THEN
    ALTER TABLE hms.inventory_items
      ADD CONSTRAINT inventory_items_item_type_check
      CHECK (item_type IN ('MEDICATION', 'MEDICAL_SUPPLY', 'CONSUMABLE', 'OTHER'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_locations_type_check' AND conrelid = 'hms.inventory_locations'::regclass) THEN
    ALTER TABLE hms.inventory_locations
      ADD CONSTRAINT inventory_locations_type_check
      CHECK (inventory_location_type IS NULL OR inventory_location_type IN ('STORE', 'PHARMACY', 'WARD', 'DEPARTMENT', 'OTHER'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_balances_nonnegative_check' AND conrelid = 'hms.stock_balances'::regclass) THEN
    ALTER TABLE hms.stock_balances
      ADD CONSTRAINT stock_balances_nonnegative_check
      CHECK (quantity_on_hand >= 0 AND quantity_reserved >= 0 AND quantity_reserved <= quantity_on_hand);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transactions_type_check' AND conrelid = 'hms.stock_transactions'::regclass) THEN
    ALTER TABLE hms.stock_transactions
      ADD CONSTRAINT stock_transactions_type_check
      CHECK (transaction_type IN ('RECEIVE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER', 'REQUISITION_ISSUE', 'DISPENSE'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transactions_quantity_positive_check' AND conrelid = 'hms.stock_transactions'::regclass) THEN
    ALTER TABLE hms.stock_transactions
      ADD CONSTRAINT stock_transactions_quantity_positive_check
      CHECK (quantity > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_transactions_location_direction_check' AND conrelid = 'hms.stock_transactions'::regclass) THEN
    ALTER TABLE hms.stock_transactions
      ADD CONSTRAINT stock_transactions_location_direction_check
      CHECK (
        (transaction_type IN ('RECEIVE', 'ADJUSTMENT_IN') AND from_location_id IS NULL AND to_location_id IS NOT NULL)
        OR (transaction_type IN ('ADJUSTMENT_OUT', 'DISPENSE') AND from_location_id IS NOT NULL AND to_location_id IS NULL)
        OR (transaction_type IN ('TRANSFER', 'REQUISITION_ISSUE') AND from_location_id IS NOT NULL AND to_location_id IS NOT NULL AND from_location_id <> to_location_id)
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requisitions_status_check' AND conrelid = 'hms.stock_requisitions'::regclass) THEN
    ALTER TABLE hms.stock_requisitions
      ADD CONSTRAINT stock_requisitions_status_check
      CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'REJECTED', 'CANCELLED'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requisitions_priority_check' AND conrelid = 'hms.stock_requisitions'::regclass) THEN
    ALTER TABLE hms.stock_requisitions
      ADD CONSTRAINT stock_requisitions_priority_check
      CHECK (priority IN ('LOW', 'NORMAL', 'HIGH'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requisition_items_requested_positive_check' AND conrelid = 'hms.stock_requisition_items'::regclass) THEN
    ALTER TABLE hms.stock_requisition_items
      ADD CONSTRAINT stock_requisition_items_requested_positive_check
      CHECK (quantity_requested > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requisition_items_approved_range_check' AND conrelid = 'hms.stock_requisition_items'::regclass) THEN
    ALTER TABLE hms.stock_requisition_items
      ADD CONSTRAINT stock_requisition_items_approved_range_check
      CHECK (quantity_approved IS NULL OR (quantity_approved >= 0 AND quantity_approved <= quantity_requested));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requisition_items_issued_range_check' AND conrelid = 'hms.stock_requisition_items'::regclass) THEN
    ALTER TABLE hms.stock_requisition_items
      ADD CONSTRAINT stock_requisition_items_issued_range_check
      CHECK (quantity_issued >= 0 AND (quantity_approved IS NULL AND quantity_issued = 0 OR quantity_approved IS NOT NULL AND quantity_issued <= quantity_approved));
  END IF;
END $$;

ALTER TABLE hms.stock_requisitions
  ALTER COLUMN status SET DEFAULT 'DRAFT',
  ALTER COLUMN priority SET DEFAULT 'NORMAL',
  ALTER COLUMN priority SET NOT NULL;

ALTER TABLE hms.stock_requisition_items
  ALTER COLUMN quantity_issued SET DEFAULT 0,
  ALTER COLUMN quantity_issued SET NOT NULL;

-- PostgreSQL 17 supports NULLS NOT DISTINCT. This prevents duplicate balances
-- for unbatched stock under concurrent inserts.
ALTER TABLE hms.stock_balances
  DROP CONSTRAINT IF EXISTS stock_balances_item_id_inventory_location_id_batch_id_key;
ALTER TABLE hms.stock_balances
  ADD CONSTRAINT stock_balances_item_id_inventory_location_id_batch_id_key
  UNIQUE NULLS NOT DISTINCT (item_id, inventory_location_id, batch_id);

WITH permission_seed(code, name, module, description) AS (
  VALUES
    ('inventory_items.read', 'Read inventory items', 'inventory', 'View organization inventory item records.'),
    ('inventory_items.create', 'Create inventory items', 'inventory', 'Create organization inventory items.'),
    ('inventory_items.update', 'Update inventory items', 'inventory', 'Update or deactivate organization inventory items.'),
    ('inventory_items.delete', 'Delete unused inventory items', 'inventory', 'Delete inventory items with no stock or dependent records.'),
    ('inventory_locations.read', 'Read inventory locations', 'inventory', 'View organization inventory locations.'),
    ('inventory_locations.create', 'Create inventory locations', 'inventory', 'Create organization inventory locations.'),
    ('inventory_locations.update', 'Update inventory locations', 'inventory', 'Update or deactivate organization inventory locations.'),
    ('inventory_locations.delete', 'Delete unused inventory locations', 'inventory', 'Delete inventory locations with no stock or dependent records.'),
    ('inventory_batches.read', 'Read inventory batches', 'inventory', 'View organization inventory batches.'),
    ('inventory_batches.create', 'Create inventory batches', 'inventory', 'Create organization inventory batches.'),
    ('inventory_batches.update', 'Update inventory batches', 'inventory', 'Update organization inventory batches.'),
    ('inventory_batches.delete', 'Delete unused inventory batches', 'inventory', 'Delete batches with no stock or dependent records.'),
    ('stock_balances.read', 'Read stock balances', 'inventory', 'View on-hand, reserved, and available stock.'),
    ('stock_balances.update', 'Update stock balances', 'inventory', 'Reserved for direct balance updates; stock changes must use audited transactions.'),
    ('stock_transactions.read', 'Read stock transactions', 'inventory', 'View organization stock transaction history.'),
    ('stock_transactions.create', 'Create stock transactions', 'inventory', 'Record inventory receipts and supported outbound operations.'),
    ('stock_transactions.adjust', 'Adjust stock', 'inventory', 'Perform audited stock adjustments.'),
    ('stock_transactions.transfer', 'Transfer stock', 'inventory', 'Transfer stock between organization inventory locations.'),
    ('stock_requisitions.read', 'Read stock requisitions', 'inventory', 'View organization stock requisitions.'),
    ('stock_requisitions.create', 'Create stock requisitions', 'inventory', 'Create organization stock requisitions.'),
    ('stock_requisitions.update', 'Update stock requisitions', 'inventory', 'Edit eligible draft or submitted requisitions.'),
    ('stock_requisitions.approve', 'Approve stock requisitions', 'inventory', 'Approve or reject submitted requisitions.'),
    ('stock_requisitions.fulfill', 'Fulfill stock requisitions', 'inventory', 'Issue approved requisition quantities from stock.'),
    ('stock_requisition_items.read', 'Read stock requisition items', 'inventory', 'View requisition item lines.'),
    ('stock_requisition_items.create', 'Create stock requisition items', 'inventory', 'Add items to eligible requisitions.'),
    ('stock_requisition_items.update', 'Update stock requisition items', 'inventory', 'Update item quantities on eligible requisitions.'),
    ('stock_requisition_items.delete', 'Delete stock requisition items', 'inventory', 'Remove item lines from eligible requisitions.')
)
INSERT INTO hms.permissions(code, name, module, description)
SELECT code, name, module, description FROM permission_seed
ON CONFLICT (code) DO NOTHING;

-- Hargeisa currently has an Administrator and a Senior Doctor role, but no
-- pharmacy or store role. Grant operational inventory access only to this
-- organization's Administrator. Other organizations' role grants are untouched.
INSERT INTO hms.role_permissions(role_id, permission_id)
SELECT r.id, p.id
FROM hms.roles r
JOIN hms.organizations o ON o.id = r.organization_id
JOIN hms.permissions p ON p.code = ANY(ARRAY[
  'inventory_items.read', 'inventory_items.create', 'inventory_items.update', 'inventory_items.delete',
  'inventory_locations.read', 'inventory_locations.create', 'inventory_locations.update', 'inventory_locations.delete',
  'inventory_batches.read', 'inventory_batches.create', 'inventory_batches.update', 'inventory_batches.delete',
  'stock_balances.read',
  'stock_transactions.read', 'stock_transactions.create', 'stock_transactions.adjust', 'stock_transactions.transfer',
  'stock_requisitions.read', 'stock_requisitions.create', 'stock_requisitions.update', 'stock_requisitions.approve', 'stock_requisitions.fulfill',
  'stock_requisition_items.read', 'stock_requisition_items.create', 'stock_requisition_items.update', 'stock_requisition_items.delete'
]::text[])
WHERE o.name = 'Hargeisa Group Hospital'
  AND r.code = 'admin'
  AND r.active = true
ON CONFLICT (role_id, permission_id) DO NOTHING;

COMMIT;
