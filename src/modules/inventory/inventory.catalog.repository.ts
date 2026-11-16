import type { PoolClient } from 'pg';
import type { CreateBatchInput, CreateItemInput, CreateLocationInput, UpdateBatchInput, UpdateItemInput, UpdateLocationInput } from './inventory.validation';
import type { InventoryDbRow } from './inventory.types';

export async function insertItem(client: PoolClient, organizationId: string, data: CreateItemInput) {
  const result = await client.query<InventoryDbRow>(`
    INSERT INTO hms.inventory_items(
      organization_id,code,name,item_type,category,unit_of_measure,medication_id,
      reorder_level,minimum_level,maximum_level,track_batch,track_expiry,active
    ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    RETURNING *
  `, [organizationId,data.code,data.name,data.itemType,data.category ?? null,data.unitOfMeasure,
    data.medicationId ?? null,data.reorderLevel ?? null,data.minimumLevel ?? null,data.maximumLevel ?? null,
    data.trackBatch,data.trackExpiry,data.active]);
  return result.rows[0];
}

const itemColumns: Record<keyof UpdateItemInput, string> = {
  code: 'code', name: 'name', itemType: 'item_type', category: 'category', unitOfMeasure: 'unit_of_measure',
  medicationId: 'medication_id', reorderLevel: 'reorder_level', minimumLevel: 'minimum_level',
  maximumLevel: 'maximum_level', trackBatch: 'track_batch', trackExpiry: 'track_expiry', active: 'active',
};

export async function updateItem(client: PoolClient, organizationId: string, itemId: string, data: UpdateItemInput) {
  const values: unknown[] = [itemId, organizationId];
  const sets = Object.entries(data).map(([field, value]) => {
    values.push(value);
    return `${itemColumns[field as keyof UpdateItemInput]}=$${values.length}`;
  });
  const result = await client.query<InventoryDbRow>(`
    UPDATE hms.inventory_items SET ${sets.join(', ')}
    WHERE id=$1 AND organization_id=$2 RETURNING *
  `, values);
  return result.rows[0] ?? null;
}

export async function itemHasReferences(client: PoolClient, itemId: string) {
  const result = await client.query(`
    SELECT EXISTS(SELECT 1 FROM hms.stock_balances WHERE item_id=$1)
      OR EXISTS(SELECT 1 FROM hms.inventory_batches WHERE item_id=$1)
      OR EXISTS(SELECT 1 FROM hms.stock_transactions WHERE item_id=$1)
      OR EXISTS(SELECT 1 FROM hms.stock_requisition_items WHERE item_id=$1) AS referenced
  `, [itemId]);
  return result.rows[0]?.referenced === true;
}

export async function deleteItem(client: PoolClient, organizationId: string, itemId: string) {
  const result = await client.query('DELETE FROM hms.inventory_items WHERE id=$1 AND organization_id=$2 RETURNING id', [itemId, organizationId]);
  return result.rows[0] ?? null;
}

export async function insertLocation(client: PoolClient, data: CreateLocationInput) {
  const result = await client.query<InventoryDbRow>(`
    INSERT INTO hms.inventory_locations(
      facility_id,location_id,department_id,code,name,inventory_location_type,active
    ) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *
  `, [data.facilityId,data.locationId ?? null,data.departmentId ?? null,data.code ?? null,data.name,
    data.inventoryLocationType ?? null,data.active]);
  return result.rows[0];
}

const locationColumns: Record<keyof UpdateLocationInput, string> = {
  facilityId: 'facility_id', locationId: 'location_id', departmentId: 'department_id', code: 'code',
  name: 'name', inventoryLocationType: 'inventory_location_type', active: 'active',
};

export async function updateLocation(client: PoolClient, locationId: string, organizationId: string, data: UpdateLocationInput) {
  const values: unknown[] = [locationId, organizationId];
  const sets = Object.entries(data).map(([field, value]) => {
    values.push(value);
    return `${locationColumns[field as keyof UpdateLocationInput]}=$${values.length}`;
  });
  const result = await client.query<InventoryDbRow>(`
    UPDATE hms.inventory_locations il SET ${sets.join(', ')}
    FROM hms.facilities f
    WHERE il.id=$1 AND f.id=il.facility_id AND f.organization_id=$2
    RETURNING il.*
  `, values);
  return result.rows[0] ?? null;
}

export async function locationHasReferences(client: PoolClient, locationId: string) {
  const result = await client.query(`
    SELECT EXISTS(SELECT 1 FROM hms.stock_balances WHERE inventory_location_id=$1)
      OR EXISTS(SELECT 1 FROM hms.stock_transactions WHERE from_location_id=$1 OR to_location_id=$1)
      OR EXISTS(SELECT 1 FROM hms.stock_requisitions WHERE from_inventory_location_id=$1) AS referenced
  `, [locationId]);
  return result.rows[0]?.referenced === true;
}

export async function deleteLocation(client: PoolClient, locationId: string, organizationId: string) {
  const result = await client.query(`
    DELETE FROM hms.inventory_locations il USING hms.facilities f
    WHERE il.id=$1 AND f.id=il.facility_id AND f.organization_id=$2 RETURNING il.id
  `, [locationId, organizationId]);
  return result.rows[0] ?? null;
}

export async function insertBatch(client: PoolClient, data: CreateBatchInput) {
  const result = await client.query<InventoryDbRow>(`
    INSERT INTO hms.inventory_batches(
      item_id,supplier_id,batch_number,lot_number,manufactured_date,expiry_date,unit_cost
    ) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *
  `, [data.itemId,data.supplierId ?? null,data.batchNumber ?? null,data.lotNumber ?? null,
    data.manufacturedDate ?? null,data.expiryDate ?? null,data.unitCost ?? null]);
  return result.rows[0];
}

/** Insert an Inventory batch from Procurement without coercing NUMERIC cost through a JS float. */
export async function insertBatchForProcurement(client: PoolClient, data: {
  itemId: string;
  supplierId: string;
  batchNumber: string | null;
  lotNumber: string | null;
  manufacturedDate: string | null;
  expiryDate: string | null;
  unitCost: string;
}) {
  const result = await client.query<InventoryDbRow>(`
    INSERT INTO hms.inventory_batches(
      item_id,supplier_id,batch_number,lot_number,manufactured_date,expiry_date,unit_cost
    ) VALUES($1,$2,$3,$4,$5::date,$6::date,$7::numeric) RETURNING *
  `, [data.itemId,data.supplierId,data.batchNumber,data.lotNumber,data.manufacturedDate,data.expiryDate,data.unitCost]);
  return result.rows[0];
}

const batchColumns: Record<keyof UpdateBatchInput, string> = {
  supplierId: 'supplier_id', batchNumber: 'batch_number', lotNumber: 'lot_number',
  manufacturedDate: 'manufactured_date', expiryDate: 'expiry_date', unitCost: 'unit_cost',
};

export async function updateBatch(client: PoolClient, batchId: string, itemId: string, organizationId: string, data: UpdateBatchInput) {
  const values: unknown[] = [batchId, itemId, organizationId];
  const sets = Object.entries(data).map(([field, value]) => {
    values.push(value);
    return `${batchColumns[field as keyof UpdateBatchInput]}=$${values.length}`;
  });
  const result = await client.query<InventoryDbRow>(`
    UPDATE hms.inventory_batches b SET ${sets.join(', ')}
    FROM hms.inventory_items i
    WHERE b.id=$1 AND b.item_id=$2 AND i.id=b.item_id AND i.organization_id=$3
    RETURNING b.*
  `, values);
  return result.rows[0] ?? null;
}

export async function batchHasReferences(client: PoolClient, batchId: string) {
  const result = await client.query(`
    SELECT EXISTS(SELECT 1 FROM hms.stock_balances WHERE batch_id=$1)
      OR EXISTS(SELECT 1 FROM hms.stock_transactions WHERE batch_id=$1) AS referenced
  `, [batchId]);
  return result.rows[0]?.referenced === true;
}

export async function deleteBatch(client: PoolClient, batchId: string, itemId: string, organizationId: string) {
  const result = await client.query(`
    DELETE FROM hms.inventory_batches b USING hms.inventory_items i
    WHERE b.id=$1 AND b.item_id=$2 AND i.id=b.item_id AND i.organization_id=$3
    RETURNING b.id
  `, [batchId,itemId,organizationId]);
  return result.rows[0] ?? null;
}
