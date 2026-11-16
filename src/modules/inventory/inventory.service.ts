import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  batchHasReferences, deleteBatch, deleteItem, deleteLocation, insertBatch, insertItem, insertLocation,
  itemHasReferences, locationHasReferences, updateBatch, updateItem, updateLocation,
} from './inventory.catalog.repository';
import {
  batchSearchSchema, createBatchSchema, createItemSchema, createLocationSchema,
  itemSearchSchema, locationSearchSchema, stockSearchSchema, transactionSearchSchema,
  updateBatchSchema, updateItemSchema, updateLocationSchema,
} from './inventory.validation';
import {
  clientGetBatch, clientGetOrganizationItem, clientGetOrganizationLocation,
  clientValidateDepartmentFacility, clientValidateLocationFacility, clientValidateMedication,
  clientValidateSupplier, getInventoryLookups, getItem, listBalances, listBatches, listItems,
  listLocations, listTransactions,
} from './inventory.repository';
import { mapInventoryRow, mapInventoryRows } from './inventory.mapper';
import type { InventorySearchPage } from './inventory.types';

function parseInput<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(message, result.error.flatten());
  return result.data;
}

function pgConflict(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505';
}

async function requireActor(client: PoolClient, organizationId: string, authUserId: string) {
  const result = await client.query<{ id: string }>(`
    SELECT s.id FROM hms.staff s JOIN hms.app_users u ON u.id=s.user_id
    WHERE s.organization_id=$1 AND u.auth_user_id=$2 AND u.status='active' LIMIT 1
  `, [organizationId, authUserId]);
  if (!result.rows[0]) throw new NotFoundError('Authenticated staff member was not found in this organization.');
  return result.rows[0].id;
}

async function assertItemReferences(client: PoolClient, organizationId: string, medicationId?: string | null) {
  if (medicationId && !await clientValidateMedication(client, organizationId, medicationId)) {
    throw new NotFoundError('Medication was not found in this organization.');
  }
}

export async function searchInventoryItemsService(organizationId: string, input: unknown) {
  const data = parseInput(itemSearchSchema, input, 'Invalid inventory item search parameters.');
  const result = await listItems(organizationId, data as InventorySearchPage);
  return { items: mapInventoryRows(result.rows), total: result.total, limit: result.limit, offset: result.offset };
}

export async function getInventoryItemService(organizationId: string, itemId: string) {
  const row = await getItem(organizationId, itemId);
  if (!row) throw new NotFoundError('Inventory item was not found in this organization.');
  const input: InventorySearchPage = { itemId, limit: 20, offset: 0 };
  const [balances, batches, transactions] = await Promise.all([
    listBalances(organizationId, input),
    listBatches(organizationId, input),
    listTransactions(organizationId, input),
  ]);
  return {
    ...mapInventoryRow(row),
    locations: mapInventoryRows(balances.rows),
    batches: mapInventoryRows(batches.rows),
    recentTransactions: mapInventoryRows(transactions.rows),
  };
}

export async function createInventoryItemService(organizationId: string, authUserId: string, input: unknown) {
  const data = parseInput(createItemSchema, input, 'Invalid inventory item data.');
  try {
    return await transaction(async (client) => {
      await requireActor(client, organizationId, authUserId);
      await assertItemReferences(client, organizationId, data.medicationId);
      const item = await insertItem(client, organizationId, data);
      await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_ITEM_CREATED', entityType: 'inventory_items', entityId: item.id, newValues: { code: item.code, name: item.name, itemType: item.item_type } });
      return mapInventoryRow(item);
    });
  } catch (error) {
    if (pgConflict(error)) throw new ConflictError(`Inventory item code '${data.code}' already exists in this organization.`);
    throw error;
  }
}

export async function updateInventoryItemService(organizationId: string, authUserId: string, itemId: string, input: unknown) {
  const data = parseInput(updateItemSchema, input, 'Invalid inventory item update data.');
  try {
    return await transaction(async (client) => {
      await requireActor(client, organizationId, authUserId);
      const existing = await clientGetOrganizationItem(client, organizationId, itemId, true);
      if (!existing) throw new NotFoundError('Inventory item was not found in this organization.');
      await assertItemReferences(client, organizationId, data.medicationId);
      if (data.minimumLevel !== undefined && data.maximumLevel === undefined && existing.maximum_level != null && data.minimumLevel != null && data.minimumLevel > Number(existing.maximum_level)) {
        throw new ValidationError('Minimum level cannot exceed the existing maximum level.');
      }
      if (data.maximumLevel !== undefined && data.minimumLevel === undefined && existing.minimum_level != null && data.maximumLevel != null && Number(existing.minimum_level) > data.maximumLevel) {
        throw new ValidationError('Maximum level cannot be less than the existing minimum level.');
      }
      const referenced = await itemHasReferences(client, itemId);
      const protectedValuesChanged = [
        [data.unitOfMeasure, existing.unit_of_measure],
        [data.medicationId, existing.medication_id],
        [data.trackBatch, existing.track_batch],
        [data.trackExpiry, existing.track_expiry],
        [data.itemType, existing.item_type],
      ].some(([nextValue, oldValue]) => nextValue !== undefined && nextValue !== oldValue);
      if (referenced && protectedValuesChanged) {
        throw new ConflictError('Item type, unit, medication link, and tracking settings cannot change after this item has inventory history. Deactivate the item and create a replacement.');
      }
      const updated = await updateItem(client, organizationId, itemId, data);
      if (!updated) throw new NotFoundError('Inventory item was not found in this organization.');
      const action = data.active === false ? 'INVENTORY_ITEM_DEACTIVATED' : data.active === true ? 'INVENTORY_ITEM_ACTIVATED' : 'INVENTORY_ITEM_UPDATED';
      await writeAuditEvent(client, { organizationId, authUserId, action, entityType: 'inventory_items', entityId: itemId, oldValues: { code: existing.code, name: existing.name, active: existing.active }, newValues: { code: updated.code, name: updated.name, active: updated.active } });
      return mapInventoryRow(updated);
    });
  } catch (error) {
    if (pgConflict(error)) throw new ConflictError(`Inventory item code '${data.code ?? ''}' already exists in this organization.`);
    throw error;
  }
}

export async function deleteInventoryItemService(organizationId: string, authUserId: string, itemId: string) {
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const existing = await clientGetOrganizationItem(client, organizationId, itemId, true);
    if (!existing) throw new NotFoundError('Inventory item was not found in this organization.');
    if (await itemHasReferences(client, itemId)) throw new ConflictError('This item has stock or transaction history. Deactivate it instead of deleting it.');
    await deleteItem(client, organizationId, itemId);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_ITEM_DELETED', entityType: 'inventory_items', entityId: itemId, oldValues: { code: existing.code, name: existing.name } });
    return { id: itemId, deleted: true };
  });
}

export async function searchInventoryLocationsService(organizationId: string, input: unknown) {
  const data = parseInput(locationSearchSchema, input, 'Invalid inventory location search parameters.');
  const result = await listLocations(organizationId, data as InventorySearchPage);
  return { items: mapInventoryRows(result.rows), total: result.total, limit: result.limit, offset: result.offset };
}

export async function createInventoryLocationService(organizationId: string, authUserId: string, input: unknown) {
  const data = parseInput(createLocationSchema, input, 'Invalid inventory location data.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const facility = await client.query('SELECT 1 FROM hms.facilities WHERE id=$1 AND organization_id=$2', [data.facilityId, organizationId]);
    if (facility.rowCount !== 1) throw new NotFoundError('Facility was not found in this organization.');
    if (data.locationId && !await clientValidateLocationFacility(client, organizationId, data.locationId, data.facilityId)) throw new ValidationError('Selected hospital location must belong to the selected facility and organization.');
    if (data.departmentId && !await clientValidateDepartmentFacility(client, organizationId, data.departmentId, data.facilityId)) throw new ValidationError('Selected department must belong to the selected facility and organization.');
    const location = await insertLocation(client, data);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_LOCATION_CREATED', entityType: 'inventory_locations', entityId: location.id, newValues: { name: location.name, code: location.code, facilityId: location.facility_id, departmentId: location.department_id } });
    return mapInventoryRow(location);
  });
}

export async function updateInventoryLocationService(organizationId: string, authUserId: string, locationId: string, input: unknown) {
  const data = parseInput(updateLocationSchema, input, 'Invalid inventory location update data.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const existing = await clientGetOrganizationLocation(client, organizationId, locationId, false, true);
    if (!existing) throw new NotFoundError('Inventory location was not found in this organization.');
    const facilityId = data.facilityId ?? existing.facility_id as string;
    const locationRef = data.locationId !== undefined ? data.locationId : existing.location_id as string | null;
    const departmentId = data.departmentId !== undefined ? data.departmentId : existing.department_id as string | null;
    const facility = await client.query('SELECT 1 FROM hms.facilities WHERE id=$1 AND organization_id=$2', [facilityId, organizationId]);
    if (facility.rowCount !== 1) throw new NotFoundError('Facility was not found in this organization.');
    if (locationRef && !await clientValidateLocationFacility(client, organizationId, locationRef, facilityId)) throw new ValidationError('Selected hospital location must belong to the selected facility and organization.');
    if (departmentId && !await clientValidateDepartmentFacility(client, organizationId, departmentId, facilityId)) throw new ValidationError('Selected department must belong to the selected facility and organization.');
    const related = await locationHasReferences(client, locationId);
    if (related && (facilityId !== existing.facility_id || locationRef !== existing.location_id || departmentId !== existing.department_id)) throw new ConflictError('Facility, hospital location, and department cannot change after stock or transaction history exists.');
    const updated = await updateLocation(client, locationId, organizationId, data);
    if (!updated) throw new NotFoundError('Inventory location was not found in this organization.');
    const action = data.active === false ? 'INVENTORY_LOCATION_DEACTIVATED' : data.active === true ? 'INVENTORY_LOCATION_ACTIVATED' : 'INVENTORY_LOCATION_UPDATED';
    await writeAuditEvent(client, { organizationId, authUserId, action, entityType: 'inventory_locations', entityId: locationId, oldValues: { name: existing.name, active: existing.active }, newValues: { name: updated.name, active: updated.active } });
    return mapInventoryRow(updated);
  });
}

export async function deleteInventoryLocationService(organizationId: string, authUserId: string, locationId: string) {
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const existing = await clientGetOrganizationLocation(client, organizationId, locationId, false, true);
    if (!existing) throw new NotFoundError('Inventory location was not found in this organization.');
    if (await locationHasReferences(client, locationId)) throw new ConflictError('This location has stock or transaction history. Deactivate it instead of deleting it.');
    await deleteLocation(client, locationId, organizationId);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_LOCATION_DELETED', entityType: 'inventory_locations', entityId: locationId, oldValues: { name: existing.name, code: existing.code } });
    return { id: locationId, deleted: true };
  });
}

export async function searchInventoryBatchesService(organizationId: string, input: unknown) {
  const data = parseInput(batchSearchSchema, input, 'Invalid inventory batch search parameters.');
  const result = await listBatches(organizationId, data as InventorySearchPage);
  return { items: mapInventoryRows(result.rows), total: result.total, limit: result.limit, offset: result.offset };
}

export async function createInventoryBatchService(organizationId: string, authUserId: string, input: unknown) {
  const data = parseInput(createBatchSchema, input, 'Invalid inventory batch data.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const item = await clientGetOrganizationItem(client, organizationId, data.itemId, true);
    if (!item) throw new NotFoundError('Inventory item was not found in this organization.');
    if (item.active !== true) throw new ConflictError('Inactive inventory items cannot receive batch records.');
    if (item.track_expiry === true && !data.expiryDate) throw new ValidationError('Expiry date is required because this item tracks expiry.');
    if (data.supplierId && !await clientValidateSupplier(client, organizationId, data.supplierId)) throw new NotFoundError('Active supplier was not found in this organization.');
    const batch = await insertBatch(client, data);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_BATCH_CREATED', entityType: 'inventory_batches', entityId: batch.id, newValues: { itemId: batch.item_id, batchNumber: batch.batch_number, lotNumber: batch.lot_number, expiryDate: batch.expiry_date } });
    return mapInventoryRow(batch);
  });
}

export async function updateInventoryBatchService(organizationId: string, authUserId: string, batchId: string, input: unknown) {
  const data = parseInput(updateBatchSchema, input, 'Invalid inventory batch update data.');
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const itemId = typeof input === 'object' && input !== null && 'itemId' in input ? String(input.itemId) : undefined;
    const existing = itemId
      ? await clientGetBatch(client, organizationId, itemId, batchId, true)
      : (await client.query(`SELECT b.* FROM hms.inventory_batches b JOIN hms.inventory_items i ON i.id=b.item_id WHERE b.id=$1 AND i.organization_id=$2 FOR UPDATE OF b`, [batchId, organizationId])).rows[0];
    if (!existing) throw new NotFoundError('Inventory batch was not found in this organization.');
    const item = await clientGetOrganizationItem(client, organizationId, existing.item_id, true);
    if (!item) throw new NotFoundError('Inventory item was not found in this organization.');
    const expiryDate = data.expiryDate !== undefined ? data.expiryDate : existing.expiry_date as string | null;
    const manufacturedDate = data.manufacturedDate !== undefined ? data.manufacturedDate : existing.manufactured_date as string | null;
    if (item.track_expiry === true && !expiryDate) throw new ValidationError('Expiry date is required because this item tracks expiry.');
    if (manufacturedDate && expiryDate && manufacturedDate > expiryDate) throw new ValidationError('Manufactured date cannot be after expiry date.');
    const retainsExistingSupplier = data.supplierId !== null && data.supplierId === existing.supplier_id;
    if (data.supplierId && !await clientValidateSupplier(client, organizationId, data.supplierId, !retainsExistingSupplier)) throw new NotFoundError('Active supplier was not found in this organization.');
    const updated = await updateBatch(client, batchId, existing.item_id, organizationId, data);
    if (!updated) throw new NotFoundError('Inventory batch was not found in this organization.');
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_BATCH_UPDATED', entityType: 'inventory_batches', entityId: batchId, oldValues: { expiryDate: existing.expiry_date, lotNumber: existing.lot_number }, newValues: { expiryDate: updated.expiry_date, lotNumber: updated.lot_number } });
    return mapInventoryRow(updated);
  });
}

export async function deleteInventoryBatchService(organizationId: string, authUserId: string, batchId: string) {
  return transaction(async (client) => {
    await requireActor(client, organizationId, authUserId);
    const result = await client.query(`SELECT b.* FROM hms.inventory_batches b JOIN hms.inventory_items i ON i.id=b.item_id WHERE b.id=$1 AND i.organization_id=$2 FOR UPDATE OF b`, [batchId, organizationId]);
    const existing = result.rows[0];
    if (!existing) throw new NotFoundError('Inventory batch was not found in this organization.');
    if (await batchHasReferences(client, batchId)) throw new ConflictError('This batch has stock or transaction history and cannot be deleted.');
    await deleteBatch(client, batchId, existing.item_id, organizationId);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'INVENTORY_BATCH_DELETED', entityType: 'inventory_batches', entityId: batchId, oldValues: { batchNumber: existing.batch_number, lotNumber: existing.lot_number } });
    return { id: batchId, deleted: true };
  });
}

export async function searchStockBalancesService(organizationId: string, input: unknown) {
  const data = parseInput(stockSearchSchema, input, 'Invalid stock balance search parameters.');
  const result = await listBalances(organizationId, data as InventorySearchPage);
  return { items: mapInventoryRows(result.rows), total: result.total, limit: result.limit, offset: result.offset };
}

export async function searchStockTransactionsService(organizationId: string, input: unknown) {
  const data = parseInput(transactionSearchSchema, input, 'Invalid stock transaction search parameters.');
  const result = await listTransactions(organizationId, data as InventorySearchPage);
  return { items: mapInventoryRows(result.rows), total: result.total, limit: result.limit, offset: result.offset };
}

export async function getInventoryLookupsService(organizationId: string) {
  const result = await getInventoryLookups(organizationId);
  return Object.fromEntries(Object.entries(result).map(([key, rows]) => [key, mapInventoryRows(rows)]));
}
