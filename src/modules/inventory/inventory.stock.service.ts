import { hospitalToday } from '@/lib/dates';
import type { PoolClient } from 'pg';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { PERMISSIONS } from '@/lib/permission-codes';
import { hasPermissionForActor } from '@/modules/rbac/authorization.service';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { adjustmentSchema, receiveStockSchema, transferSchema } from './inventory.validation';
import {
  clientAdjustBalance, clientFindFefoBatches, clientGetBatch, clientGetOrganizationItem,
  clientGetOrganizationLocation, clientInsertStockTransaction, clientLockBalance, clientResolveActor,
  clientValidateBatchNotExpired,
} from './inventory.repository';
import { preferredFefoBatch } from './inventory.rules';
import { mapInventoryRow } from './inventory.mapper';
import type { InventoryDbRow } from './inventory.types';

type BatchRow = InventoryDbRow | null;

function parse<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, input: unknown, message: string) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(message, result.error.flatten());
  return result.data;
}

function number(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateOnly(value: unknown) {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

async function actorFor(client: PoolClient, organizationId: string, authUserId: string) {
  const actor = await clientResolveActor(client, organizationId, authUserId);
  if (!actor) throw new NotFoundError('Authenticated staff member was not found in this organization.');
  return actor;
}

async function requireItemAndLocation(client: PoolClient, organizationId: string, itemId: string, locationId: string) {
  const item = await clientGetOrganizationItem(client, organizationId, itemId, true);
  if (!item) throw new NotFoundError('Inventory item was not found in this organization.');
  if (item.active !== true) throw new ConflictError('Inactive inventory items cannot change stock.');
  const location = await clientGetOrganizationLocation(client, organizationId, locationId, true, true);
  if (!location) throw new NotFoundError('Active inventory location was not found in this organization.');
  return { item, location };
}

export async function resolveInventoryBatch(client: PoolClient, organizationId: string, item: InventoryDbRow, batchId?: string | null): Promise<BatchRow> {
  const required = item.track_batch === true || item.track_expiry === true;
  if (required && !batchId) throw new ValidationError('A batch is required for this inventory item.');
  if (!batchId) return null;
  const batch = await clientGetBatch(client, organizationId, String(item.id), batchId, true);
  if (!batch) throw new NotFoundError('Batch was not found for this inventory item and organization.');
  if (item.track_expiry === true && !batch.expiry_date) throw new ConflictError('This item tracks expiry, but the selected batch has no expiry date.');
  return batch;
}

async function lockFefoBalances(client: PoolClient, itemId: string, locationId: string) {
  await client.query(`
    SELECT sb.id FROM hms.stock_balances sb
    LEFT JOIN hms.inventory_batches b ON b.id=sb.batch_id AND b.item_id=sb.item_id
    WHERE sb.item_id=$1 AND sb.inventory_location_id=$2
    ORDER BY b.expiry_date NULLS LAST,b.id NULLS FIRST,sb.id
    FOR UPDATE OF sb
  `, [itemId, locationId]);
}

export async function validateFefoBatchSelection(
  client: PoolClient,
  authUserId: string,
  organizationId: string,
  item: InventoryDbRow,
  facilityId: string,
  departmentId: string | null,
  locationId: string,
  batch: BatchRow,
  overrideReason?: string | null,
) {
  if (item.track_expiry !== true || !batch) return null;
  await lockFefoBalances(client, String(item.id), locationId);
  const expired = !await clientValidateBatchNotExpired(client, String(batch.id));
  if (expired) throw new ConflictError('Expired batches cannot be dispensed, issued, transferred, or adjusted.');
  const asOf = await client.query<{ as_of: string } & InventoryDbRow>('SELECT CURRENT_DATE::text AS as_of');
  const candidates = await clientFindFefoBatches(client, String(item.id), locationId);
  const preferred = preferredFefoBatch(candidates.map((row) => ({
    id: String(row.id),
    expiryDate: row.expiry_date ? dateOnly(row.expiry_date) : null,
    available: number(row.available_quantity),
  })), asOf.rows[0]?.as_of ?? hospitalToday());
  if (preferred && String(batch.id) === preferred.id) return null;
  const canOverride = await hasPermissionForActor(
    client,
    authUserId,
    organizationId,
    PERMISSIONS.INVENTORY.FEFO_OVERRIDE,
    facilityId,
    departmentId,
  );
  if (!canOverride) {
    throw new ForbiddenError(`Give the batch that expires soonest (oldest expiry first). You may not choose a later batch; ask the pharmacist in charge. Required permission: '${PERMISSIONS.INVENTORY.FEFO_OVERRIDE}'.`);
  }
  if (!overrideReason?.trim()) {
    if (!preferred && expired) throw new ConflictError('No batch in stock that has not expired.');
    throw new ValidationError('This batch does not expire first. Give the batch that expires soonest (oldest expiry first), or write why not.');
  }
  return overrideReason.trim();
}

async function decreaseStock(client: PoolClient, itemId: string, locationId: string, batchId: string | null, quantity: number) {
  const balance = await clientLockBalance(client, itemId, locationId, batchId);
  const onHand = number(balance.quantity_on_hand);
  const reserved = number(balance.quantity_reserved);
  const available = onHand - reserved;
  if (quantity > available) throw new ConflictError(`Insufficient available stock. Available: ${available}.`);
  const updated = await clientAdjustBalance(client, String(balance.id), -quantity);
  return { previous: { onHand, reserved, available }, updated };
}

async function increaseStock(client: PoolClient, itemId: string, locationId: string, batchId: string | null, quantity: number | string) {
  const balance = await clientLockBalance(client, itemId, locationId, batchId);
  const previous = { onHand: number(balance.quantity_on_hand), reserved: number(balance.quantity_reserved) };
  const updated = await clientAdjustBalance(client, String(balance.id), quantity);
  return { previous, updated };
}

/** Move stock from one active same-organization location to another inside the caller's transaction. */
export async function moveStockInTransaction(client: PoolClient, input: {
  organizationId: string;
  actorAuthUserId: string;
  actorAppUserId: string;
  item: InventoryDbRow;
  batch: BatchRow;
  fromLocationId: string;
  toLocationId: string;
  quantity: number;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  transactionType?: 'TRANSFER' | 'REQUISITION_ISSUE';
  fefoOverrideReason?: string | null;
}) {
  if (input.fromLocationId === input.toLocationId) throw new ValidationError('Source and destination must be different locations.');
  if (input.item.active !== true) throw new ConflictError('Inactive inventory items cannot change stock.');
  const locations = [input.fromLocationId, input.toLocationId].sort();
  const scoped = new Map<string, InventoryDbRow>();
  for (const locationId of locations) {
    const location = await clientGetOrganizationLocation(client, input.organizationId, locationId, true, true);
    if (!location) throw new NotFoundError('Source or destination active inventory location was not found in this organization.');
    scoped.set(locationId, location);
  }
  const from = scoped.get(input.fromLocationId);
  const to = scoped.get(input.toLocationId);
  if (!from || !to) throw new Error('Inventory locations could not be locked.');

  const type = input.transactionType ?? 'TRANSFER';
  const override = await validateFefoBatchSelection(client, input.actorAuthUserId, input.organizationId, input.item, String(from.facility_id), from.department_id ? String(from.department_id) : null, input.fromLocationId, input.batch, input.fefoOverrideReason);

  // All balance rows are locked by stable location order before either quantity changes.
  const balances = new Map<string, InventoryDbRow>();
  for (const locationId of locations) {
    balances.set(locationId, await clientLockBalance(client, String(input.item.id), locationId, input.batch ? String(input.batch.id) : null));
  }
  const source = balances.get(input.fromLocationId);
  const destination = balances.get(input.toLocationId);
  if (!source || !destination) throw new Error('Inventory balance could not be locked.');
  const available = number(source.quantity_on_hand) - number(source.quantity_reserved);
  if (input.quantity > available) throw new ConflictError(`Insufficient available stock. Available: ${available}.`);
  const updatedSource = await clientAdjustBalance(client, String(source.id), -input.quantity);
  const updatedDestination = await clientAdjustBalance(client, String(destination.id), input.quantity);
  const stockTransaction = await clientInsertStockTransaction(client, {
    itemId: String(input.item.id), batchId: input.batch ? String(input.batch.id) : null,
    fromLocationId: input.fromLocationId, toLocationId: input.toLocationId,
    type, quantity: input.quantity, unitCost: input.batch ? number(input.batch.unit_cost) : null,
    referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null,
    reason: [input.reason, override ? `Not oldest expiry first: ${override}` : null].filter(Boolean).join(' | ') || null,
    actorUserId: input.actorAppUserId,
    metadata: override ? { fefoOverrideReason: override } : undefined,
  });
  await writeAuditEvent(client, {
    organizationId: input.organizationId, authUserId: input.actorAuthUserId,
    action: type === 'REQUISITION_ISSUE' ? 'REQUISITION_FULFILLED' : 'STOCK_TRANSFERRED',
    entityType: 'stock_transactions', entityId: String(stockTransaction.id),
    oldValues: { sourceOnHand: source.quantity_on_hand, destinationOnHand: destination.quantity_on_hand },
    newValues: { itemId: input.item.id, batchId: input.batch?.id ?? null, fromLocationId: input.fromLocationId, toLocationId: input.toLocationId, quantity: input.quantity, reason: input.reason ?? null, fefoOverrideReason: override, fefoOverrideAuthorizedBy: override ? input.actorAuthUserId : null, sourceOnHand: updatedSource.quantity_on_hand, destinationOnHand: updatedDestination.quantity_on_hand, referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null },
  });
  return { stockTransaction, updatedSource, updatedDestination, fefoOverrideReason: override };
}

export async function receiveStockService(organizationId: string, authUserId: string, input: unknown) {
  const data = parse(receiveStockSchema, input, 'Invalid stock receipt.');
  return transaction(async (client) => {
    return receiveStockInTransaction(client, {
      organizationId, authUserId, itemId: data.itemId, locationId: data.locationId,
      batchId: data.batchId, quantity: data.quantity, unitCost: data.unitCost,
      referenceType: data.referenceType, referenceId: data.referenceId, reason: data.reason,
    });
  });
}

/**
 * Receive stock inside a caller-owned transaction. Procurement uses this so
 * receipt rows, stock balances, movement history, and both audit events commit
 * or roll back together. Decimal strings pass through to PostgreSQL unchanged.
 */
export async function receiveStockInTransaction(client: PoolClient, input: {
  organizationId: string;
  authUserId: string;
  itemId: string;
  locationId: string;
  batchId?: string | null;
  quantity: number | string;
  unitCost?: number | string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  reason?: string | null;
}) {
  const actor = await actorFor(client, input.organizationId, input.authUserId);
  const { item, location } = await requireItemAndLocation(client, input.organizationId, input.itemId, input.locationId);
  const batch = await resolveInventoryBatch(client, input.organizationId, item, input.batchId);
  // A batch without a recorded cost must stay NULL (String(null) would send the text "null" to a numeric column).
  const unitCost = input.unitCost ?? (batch?.unit_cost != null ? String(batch.unit_cost) : null);
  const balance = await increaseStock(client, input.itemId, input.locationId, batch ? String(batch.id) : null, input.quantity);
  const stockTransaction = await clientInsertStockTransaction(client, {
    itemId: input.itemId, batchId: batch ? String(batch.id) : null, fromLocationId: null,
    toLocationId: String(location.id), type: 'RECEIVE', quantity: input.quantity, unitCost,
    referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null,
    reason: input.reason ?? null, actorUserId: actor.app_user_id,
  });
  await writeAuditEvent(client, {
    organizationId: input.organizationId, authUserId: input.authUserId,
    action: 'STOCK_RECEIVED', entityType: 'stock_transactions', entityId: String(stockTransaction.id),
    newValues: { itemId: input.itemId, locationId: input.locationId, batchId: batch?.id ?? null, quantity: input.quantity, balance: balance.updated.quantity_on_hand },
  });
  return mapInventoryRow(stockTransaction);
}

export async function adjustStockService(organizationId: string, authUserId: string, input: unknown) {
  const data = parse(adjustmentSchema, input, 'Invalid stock adjustment.');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const { item, location } = await requireItemAndLocation(client, organizationId, data.itemId, data.locationId);
    const batch = await resolveInventoryBatch(client, organizationId, item, data.batchId);
    const isIncrease = data.direction === 'ADJUSTMENT_IN';
    const override = isIncrease ? null : await validateFefoBatchSelection(client, authUserId, organizationId, item, String(location.facility_id), location.department_id ? String(location.department_id) : null, data.locationId, batch, data.fefoOverrideReason);
    const balance = isIncrease
      ? await increaseStock(client, data.itemId, data.locationId, batch ? String(batch.id) : null, data.quantity)
      : await decreaseStock(client, data.itemId, data.locationId, batch ? String(batch.id) : null, data.quantity);
    const stockTransaction = await clientInsertStockTransaction(client, {
      itemId: data.itemId, batchId: batch ? String(batch.id) : null,
      fromLocationId: isIncrease ? null : String(location.id), toLocationId: isIncrease ? String(location.id) : null,
      type: data.direction, quantity: data.quantity, unitCost: batch ? number(batch.unit_cost) : null,
      reason: [data.reason, override ? `Not oldest expiry first: ${override}` : null].filter(Boolean).join(' | '), actorUserId: actor.app_user_id,
      metadata: override ? { fefoOverrideReason: override } : undefined,
    });
    await writeAuditEvent(client, { organizationId, authUserId, action: 'STOCK_ADJUSTED', entityType: 'stock_transactions', entityId: String(stockTransaction.id), oldValues: { onHand: 'onHand' in balance.previous ? balance.previous.onHand : undefined }, newValues: { itemId: data.itemId, locationId: data.locationId, batchId: batch?.id ?? null, direction: data.direction, quantity: data.quantity, reason: data.reason, fefoOverrideReason: override, fefoOverrideAuthorizedBy: override ? authUserId : null, onHand: balance.updated.quantity_on_hand } });
    return mapInventoryRow(stockTransaction);
  });
}

export async function transferStockService(organizationId: string, authUserId: string, input: unknown) {
  const data = parse(transferSchema, input, 'Invalid stock transfer.');
  return transaction(async (client) => {
    const actor = await actorFor(client, organizationId, authUserId);
    const item = await clientGetOrganizationItem(client, organizationId, data.itemId, true);
    if (!item) throw new NotFoundError('Inventory item was not found in this organization.');
    if (item.active !== true) throw new ConflictError('Inactive inventory items cannot change stock.');
    const batch = await resolveInventoryBatch(client, organizationId, item, data.batchId);
    const moved = await moveStockInTransaction(client, {
      organizationId, actorAuthUserId: authUserId, actorAppUserId: actor.app_user_id,
      item, batch, fromLocationId: data.fromLocationId, toLocationId: data.toLocationId,
      quantity: data.quantity, reason: data.reason, fefoOverrideReason: data.fefoOverrideReason,
    });
    return mapInventoryRow(moved.stockTransaction);
  });
}

export async function consumeInventoryForDispense(client: PoolClient, input: {
  organizationId: string; authUserId: string; actorAppUserId: string; itemId: string;
  locationId: string; batchId?: string | null; quantity: number;
  fefoOverrideReason?: string | null; dispenseId: string; unit?: string | null;
}) {
  const { item, location } = await requireItemAndLocation(client, input.organizationId, input.itemId, input.locationId);
  if (input.unit && input.unit.trim().toLocaleLowerCase() !== String(item.unit_of_measure).trim().toLocaleLowerCase()) {
    throw new ValidationError(`Dispense unit must match the inventory unit (${item.unit_of_measure}).`);
  }
  const batch = await resolveInventoryBatch(client, input.organizationId, item, input.batchId);
  const override = await validateFefoBatchSelection(client, input.authUserId, input.organizationId, item, String(location.facility_id), location.department_id ? String(location.department_id) : null, input.locationId, batch, input.fefoOverrideReason);
  const balance = await decreaseStock(client, input.itemId, input.locationId, batch ? String(batch.id) : null, input.quantity);
  const stockTransaction = await clientInsertStockTransaction(client, {
    itemId: input.itemId, batchId: batch ? String(batch.id) : null,
    fromLocationId: String(location.id), toLocationId: null, type: 'DISPENSE', quantity: input.quantity,
    unitCost: batch ? number(batch.unit_cost) : null, referenceType: 'medication_dispense',
    referenceId: input.dispenseId, reason: override ? `Not oldest expiry first: ${override}` : null,
    actorUserId: input.actorAppUserId, metadata: override ? { fefoOverrideReason: override } : undefined,
  });
  await writeAuditEvent(client, { organizationId: input.organizationId, authUserId: input.authUserId, action: 'INVENTORY_DISPENSED', entityType: 'stock_transactions', entityId: String(stockTransaction.id), newValues: { dispenseId: input.dispenseId, itemId: input.itemId, locationId: input.locationId, batchId: batch?.id ?? null, quantity: input.quantity, fefoOverrideReason: override, fefoOverrideAuthorizedBy: override ? input.authUserId : null, quantityOnHand: balance.updated.quantity_on_hand } });
  return { item, location, batch, balance, stockTransaction, fefoOverrideReason: override };
}

export async function linkedDispenseInventoryOptions(organizationId: string, medicationId: string) {
  const [items, linked, locations, rows, today] = await Promise.all([
    query<InventoryDbRow>(`SELECT i.* FROM hms.inventory_items i WHERE i.organization_id=$1 AND i.medication_id=$2 AND i.active=true ORDER BY i.name,i.code`, [organizationId, medicationId]),
    query<{ exists: boolean } & InventoryDbRow>(`SELECT EXISTS(SELECT 1 FROM hms.inventory_items WHERE organization_id=$1 AND medication_id=$2) AS exists`, [organizationId, medicationId]),
    query<InventoryDbRow>(`SELECT il.id,il.name,il.code,il.facility_id,f.name AS facility_name FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id WHERE f.organization_id=$1 AND il.active=true ORDER BY f.name,il.name`, [organizationId]),
    query<InventoryDbRow>(`
      SELECT sb.item_id,sb.inventory_location_id,sb.batch_id,sb.quantity_on_hand,sb.quantity_reserved,
        sb.quantity_on_hand-sb.quantity_reserved AS available_quantity,
        b.batch_number,b.lot_number,b.expiry_date
      FROM hms.stock_balances sb JOIN hms.inventory_items i ON i.id=sb.item_id
      JOIN hms.inventory_locations il ON il.id=sb.inventory_location_id
      JOIN hms.facilities f ON f.id=il.facility_id
      LEFT JOIN hms.inventory_batches b ON b.id=sb.batch_id AND b.item_id=i.id
      WHERE i.organization_id=$1 AND i.medication_id=$2 AND i.active=true AND f.organization_id=$1 AND il.active=true
        AND sb.quantity_on_hand > sb.quantity_reserved
      ORDER BY b.expiry_date NULLS LAST,i.name,f.name,il.name
    `, [organizationId, medicationId]),
    query<{ today: string } & InventoryDbRow>('SELECT CURRENT_DATE::text AS today'),
  ]);
  const todayString = today.rows[0]?.today ?? '';
  return {
    hasLinkedItem: linked.rows[0]?.exists === true,
    items: items.rows.map(mapInventoryRow),
    locations: locations.rows.map(mapInventoryRow),
    balances: rows.rows.map((row) => {
      const expiryDate = dateOnly(row.expiry_date);
      return mapInventoryRow({ ...row, expired: expiryDate !== '' && expiryDate < todayString });
    }),
  };
}

export async function linkedDispenseInventoryStatus(organizationId: string, medicationId: string) {
  const result = await query<{ exists: boolean } & InventoryDbRow>(
    `SELECT EXISTS(SELECT 1 FROM hms.inventory_items WHERE organization_id=$1 AND medication_id=$2) AS exists`,
    [organizationId, medicationId],
  );
  return { hasLinkedItem: result.rows[0]?.exists === true, items: [], locations: [], balances: [] };
}
