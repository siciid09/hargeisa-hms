import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { mapInventoryRow, mapInventoryRows } from './inventory.mapper';
import {
  clientGetOrganizationItem, clientGetOrganizationLocation, clientResolveActor,
  clientResolveDepartmentInventoryLocation, clientValidateDepartment, clientValidateDepartmentFacility,
} from './inventory.repository';
import { canTransitionRequisition } from './inventory.rules';
import {
  createRequisitionSchema, requisitionActionSchema, requisitionSearchSchema, updateRequisitionSchema,
} from './inventory.validation';
import { moveStockInTransaction, resolveInventoryBatch } from './inventory.stock.service';
import type { InventoryDbRow } from './inventory.types';

type RequisitionState = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PARTIALLY_FULFILLED' | 'FULFILLED' | 'REJECTED' | 'CANCELLED';

function parse<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, input: unknown, message: string) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(message, result.error.flatten());
  return result.data;
}

function amount(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function actor(client: PoolClient, organizationId: string, authUserId: string) {
  const found = await clientResolveActor(client, organizationId, authUserId);
  if (!found) throw new NotFoundError('Authenticated staff member was not found in this organization.');
  return found;
}

async function findLockedRequisition(client: PoolClient, organizationId: string, id: string) {
  const result = await client.query<InventoryDbRow>(`
    SELECT r.*,d.facility_id,f.organization_id
    FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id=r.requesting_department_id
    JOIN hms.facilities f ON f.id=d.facility_id
    WHERE r.id=$1 AND f.organization_id=$2
    FOR UPDATE OF r
  `, [id, organizationId]);
  const requisition = result.rows[0];
  if (!requisition) throw new NotFoundError('Stock requisition was not found in this organization.');
  const rows = await client.query<InventoryDbRow>(`
    SELECT ri.*,i.code AS item_code,i.name AS item_name,i.unit_of_measure,i.track_batch,i.track_expiry
    FROM hms.stock_requisition_items ri JOIN hms.inventory_items i ON i.id=ri.item_id
    WHERE ri.requisition_id=$1 AND i.organization_id=$2
    ORDER BY ri.item_id FOR UPDATE OF ri
  `, [id, organizationId]);
  return { requisition, items: rows.rows };
}

async function insertItems(client: PoolClient, requisitionId: string, organizationId: string, items: Array<{ itemId: string; quantityRequested: number }>) {
  for (const line of items) {
    const item = await clientGetOrganizationItem(client, organizationId, line.itemId, true);
    if (!item) throw new NotFoundError('A requested inventory item was not found in this organization.');
    if (item.active !== true) throw new ConflictError('Inactive inventory items cannot be added to a requisition.');
    await client.query(`
      INSERT INTO hms.stock_requisition_items(requisition_id,item_id,quantity_requested,quantity_approved,quantity_issued)
      VALUES($1,$2,$3,NULL,0)
    `, [requisitionId, line.itemId, line.quantityRequested]);
  }
}

export async function searchRequisitionsService(organizationId: string, input: unknown) {
  const data = parse(requisitionSearchSchema, input, 'Invalid stock requisition search parameters.');
  const result = await query(`
    SELECT COUNT(*)::text AS total FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id=r.requesting_department_id
    JOIN hms.facilities f ON f.id=d.facility_id
    WHERE f.organization_id=$1
      AND ($2::text IS NULL OR r.status=$2)
      AND ($3::text IS NULL OR r.priority=$3)
      AND ($4::uuid IS NULL OR r.requesting_department_id=$4)
      AND ($5::uuid IS NULL OR r.from_inventory_location_id=$5)
      AND ($6::text IS NULL OR r.id::text ILIKE '%'||$6||'%' OR COALESCE(r.notes,'') ILIKE '%'||$6||'%' OR d.name ILIKE '%'||$6||'%')
  `, [organizationId, data.status ?? null, data.priority ?? null, data.departmentId ?? null, data.locationId ?? null, data.q ?? null]);
  const page = await query<InventoryDbRow>(`
    SELECT r.*,d.name AS requesting_department_name,f.name AS facility_name,CASE WHEN sourcef.id IS NOT NULL THEN il.name END AS source_location_name,
      COALESCE(NULLIF(req.display_name,''),NULLIF(CONCAT_WS(' ',req.first_name,req.last_name),'')) AS requested_by_name,
      COALESCE(NULLIF(app.display_name,''),NULLIF(CONCAT_WS(' ',app.first_name,app.last_name),'')) AS approved_by_name,
      COUNT(ri.id)::int AS item_count,COALESCE(SUM(ri.quantity_requested),0) AS total_quantity_requested,
      COALESCE(SUM(ri.quantity_approved),0) AS total_quantity_approved,COALESCE(SUM(ri.quantity_issued),0) AS total_quantity_issued
    FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id=r.requesting_department_id JOIN hms.facilities f ON f.id=d.facility_id
    LEFT JOIN hms.inventory_locations il ON il.id=r.from_inventory_location_id
    LEFT JOIN hms.facilities sourcef ON sourcef.id=il.facility_id AND sourcef.organization_id=f.organization_id
    LEFT JOIN hms.staff req ON req.id=r.requested_by_staff_id AND req.organization_id=f.organization_id
    LEFT JOIN hms.staff app ON app.id=r.approved_by_staff_id AND app.organization_id=f.organization_id
    LEFT JOIN hms.stock_requisition_items ri ON ri.requisition_id=r.id
    WHERE f.organization_id=$1
      AND ($2::text IS NULL OR r.status=$2) AND ($3::text IS NULL OR r.priority=$3)
      AND ($4::uuid IS NULL OR r.requesting_department_id=$4) AND ($5::uuid IS NULL OR r.from_inventory_location_id=$5)
      AND ($6::text IS NULL OR r.id::text ILIKE '%'||$6||'%' OR COALESCE(r.notes,'') ILIKE '%'||$6||'%' OR d.name ILIKE '%'||$6||'%')
    GROUP BY r.id,d.name,f.name,il.name,sourcef.id,req.display_name,req.first_name,req.last_name,app.display_name,app.first_name,app.last_name
    ORDER BY r.requested_at DESC,r.id DESC LIMIT $7 OFFSET $8
  `, [organizationId, data.status ?? null, data.priority ?? null, data.departmentId ?? null, data.locationId ?? null, data.q ?? null, data.limit, data.offset]);
  return { items: mapInventoryRows(page.rows), total: Number(result.rows[0]?.total ?? 0), limit: data.limit, offset: data.offset };
}

export async function getRequisitionService(organizationId: string, requisitionId: string) {
  const result = await query<InventoryDbRow>(`
    SELECT r.*,d.name AS requesting_department_name,f.name AS facility_name,CASE WHEN sourcef.id IS NOT NULL THEN il.name END AS source_location_name,
      COALESCE(NULLIF(req.display_name,''),NULLIF(CONCAT_WS(' ',req.first_name,req.last_name),'')) AS requested_by_name,
      COALESCE(NULLIF(app.display_name,''),NULLIF(CONCAT_WS(' ',app.first_name,app.last_name),'')) AS approved_by_name
    FROM hms.stock_requisitions r JOIN hms.departments d ON d.id=r.requesting_department_id
    JOIN hms.facilities f ON f.id=d.facility_id LEFT JOIN hms.inventory_locations il ON il.id=r.from_inventory_location_id
    LEFT JOIN hms.facilities sourcef ON sourcef.id=il.facility_id AND sourcef.organization_id=f.organization_id
    LEFT JOIN hms.staff req ON req.id=r.requested_by_staff_id AND req.organization_id=f.organization_id
    LEFT JOIN hms.staff app ON app.id=r.approved_by_staff_id AND app.organization_id=f.organization_id
    WHERE r.id=$1 AND f.organization_id=$2 LIMIT 1
  `, [requisitionId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Stock requisition was not found in this organization.');
  const items = await query<InventoryDbRow>(`
    SELECT ri.*,i.code AS item_code,i.name AS item_name,i.unit_of_measure,i.track_batch,i.track_expiry,
      COALESCE(SUM(sb.quantity_on_hand-sb.quantity_reserved),0) AS source_available
    FROM hms.stock_requisition_items ri JOIN hms.inventory_items i ON i.id=ri.item_id
    LEFT JOIN hms.stock_balances sb ON sb.item_id=i.id AND sb.inventory_location_id=$3
    WHERE ri.requisition_id=$1 AND i.organization_id=$2 GROUP BY ri.id,i.id ORDER BY i.name,i.code
  `, [requisitionId, organizationId, result.rows[0].from_inventory_location_id]);
  return { ...mapInventoryRow(result.rows[0]), items: mapInventoryRows(items.rows) };
}

export async function createRequisitionService(organizationId: string, authUserId: string, input: unknown) {
  const data = parse(createRequisitionSchema, input, 'Invalid stock requisition.');
  const id = await transaction(async (client) => {
    const currentActor = await actor(client, organizationId, authUserId);
    const department = await clientValidateDepartment(client, organizationId, data.requestingDepartmentId);
    if (!department) throw new NotFoundError('Requesting department was not found in this organization.');
    if (!await clientValidateDepartmentFacility(client, organizationId, data.requestingDepartmentId, String(department.facility_id))) throw new ValidationError('Requesting department facility is invalid.');
    const source = await clientGetOrganizationLocation(client, organizationId, data.fromInventoryLocationId, true, true);
    if (!source) throw new NotFoundError('Source inventory location was not found in this organization.');
    const inserted = await client.query<InventoryDbRow>(`
      INSERT INTO hms.stock_requisitions(requesting_department_id,from_inventory_location_id,requested_by_staff_id,status,priority,requested_at,notes)
      VALUES($1,$2,$3,'DRAFT',$4,now(),$5) RETURNING *
    `, [data.requestingDepartmentId, data.fromInventoryLocationId, currentActor.staff_id, data.priority, data.notes ?? null]);
    const requisition = inserted.rows[0];
    await insertItems(client, String(requisition.id), organizationId, data.items);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'STOCK_REQUISITION_CREATED', entityType: 'stock_requisitions', entityId: String(requisition.id), newValues: { status: 'DRAFT', priority: data.priority, requestingDepartmentId: data.requestingDepartmentId, fromInventoryLocationId: data.fromInventoryLocationId, items: data.items } });
    return String(requisition.id);
  });
  return getRequisitionService(organizationId, id);
}

export async function updateRequisitionService(organizationId: string, authUserId: string, requisitionId: string, input: unknown) {
  const data = parse(updateRequisitionSchema, input, 'Invalid stock requisition update.');
  const id = await transaction(async (client) => {
    await actor(client, organizationId, authUserId);
    const { requisition, items } = await findLockedRequisition(client, organizationId, requisitionId);
    const status = String(requisition.status) as RequisitionState;
    if (!['DRAFT', 'SUBMITTED'].includes(status)) throw new ConflictError('Only draft or submitted requisitions can be edited.');
    const oldValues = { priority: requisition.priority, notes: requisition.notes, items: items.map((line) => ({ itemId: line.item_id, quantityRequested: line.quantity_requested })) };
    if (data.items) {
      await client.query('DELETE FROM hms.stock_requisition_items WHERE requisition_id=$1', [requisitionId]);
      await insertItems(client, requisitionId, organizationId, data.items);
    }
    await client.query('UPDATE hms.stock_requisitions SET priority=COALESCE($2,priority),notes=CASE WHEN $3::boolean THEN $4 ELSE notes END WHERE id=$1', [requisitionId, data.priority ?? null, data.notes !== undefined, data.notes ?? null]);
    await writeAuditEvent(client, { organizationId, authUserId, action: 'STOCK_REQUISITION_UPDATED', entityType: 'stock_requisitions', entityId: requisitionId, oldValues, newValues: { priority: data.priority ?? requisition.priority, notes: data.notes !== undefined ? data.notes : requisition.notes, items: data.items ?? oldValues.items } });
    return requisitionId;
  });
  return getRequisitionService(organizationId, id);
}

export async function actOnRequisitionService(organizationId: string, authUserId: string, requisitionId: string, input: unknown) {
  const data = parse(requisitionActionSchema, input, 'Invalid stock requisition action.');
  const id = await transaction(async (client) => {
    const currentActor = await actor(client, organizationId, authUserId);
    const { requisition, items } = await findLockedRequisition(client, organizationId, requisitionId);
    const current = String(requisition.status) as RequisitionState;
    let next: RequisitionState;

    if (data.action === 'submit') {
      next = 'SUBMITTED';
      if (!canTransitionRequisition(current, next, amount(requisition.total_quantity_issued))) throw new ConflictError(`A requisition cannot be submitted from ${current}.`);
      if (items.length === 0) throw new ValidationError('A requisition needs at least one item before submission.');
      await client.query(`UPDATE hms.stock_requisitions SET status=$2,requested_at=now() WHERE id=$1`, [requisitionId, next]);
    } else if (data.action === 'approve') {
      next = 'APPROVED';
      if (!canTransitionRequisition(current, next)) throw new ConflictError(`A requisition cannot be approved from ${current}.`);
      const approved = new Map<string, number>();
      for (const line of data.items) {
        if (approved.has(line.itemId)) throw new ValidationError('Each requisition item can be approved only once.');
        approved.set(line.itemId, line.quantityApproved);
      }
      if (approved.size !== items.length || items.some((line) => !approved.has(String(line.item_id)))) throw new ValidationError('Approval must include an approved quantity for every requisition item.');
      for (const line of items) {
        const quantity = approved.get(String(line.item_id));
        if (quantity === undefined || quantity > amount(line.quantity_requested)) throw new ValidationError('Approved quantities cannot exceed the requested quantities.');
        await client.query('UPDATE hms.stock_requisition_items SET quantity_approved=$3 WHERE requisition_id=$1 AND item_id=$2', [requisitionId, line.item_id, quantity]);
      }
      await client.query('UPDATE hms.stock_requisitions SET status=$2,approved_by_staff_id=$3,approved_at=now() WHERE id=$1', [requisitionId, next, currentActor.staff_id]);
    } else if (data.action === 'reject') {
      next = 'REJECTED';
      if (!canTransitionRequisition(current, next)) throw new ConflictError(`A requisition cannot be rejected from ${current}.`);
      await client.query(`UPDATE hms.stock_requisitions SET status=$2,notes=CASE WHEN $3::text IS NULL THEN notes ELSE concat_ws(E'\n',$4,'Rejection reason: '||$3) END WHERE id=$1`, [requisitionId, next, data.reason ?? null, requisition.notes]);
    } else if (data.action === 'cancel') {
      next = 'CANCELLED';
      const issued = items.reduce((sum, line) => sum + amount(line.quantity_issued), 0);
      if (!canTransitionRequisition(current, next, issued)) throw new ConflictError(`A requisition cannot be cancelled from ${current} after stock has been issued.`);
      await client.query(`UPDATE hms.stock_requisitions SET status=$2,notes=CASE WHEN $3::text IS NULL THEN notes ELSE concat_ws(E'\n',$4,'Cancellation reason: '||$3) END WHERE id=$1`, [requisitionId, next, data.reason ?? null, requisition.notes]);
    } else {
      if (!['APPROVED', 'PARTIALLY_FULFILLED'].includes(current)) throw new ConflictError(`A requisition cannot be fulfilled from ${current}.`);
      if (data.items.length === 0 && items.some((line) => amount(line.quantity_approved) > amount(line.quantity_issued))) {
        throw new ValidationError('Enter an issue quantity for at least one approved item.');
      }
      const destinationRows = await clientResolveDepartmentInventoryLocation(client, organizationId, String(requisition.requesting_department_id));
      if (destinationRows.length === 0) throw new ConflictError('The requesting department has no active inventory location for fulfillment.');
      if (destinationRows.length > 1) throw new ConflictError('The requesting department has more than one active inventory location; a single destination is required.');
      const destinationId = String(destinationRows[0].id);
      if (destinationId === String(requisition.from_inventory_location_id)) throw new ConflictError('The source and requesting department inventory locations must be different.');
      const increments = new Map<string, number>();
      for (const line of data.items) increments.set(line.itemId, (increments.get(line.itemId) ?? 0) + line.quantity);
      for (const [itemId, quantity] of increments) {
        const line = items.find((item) => String(item.item_id) === itemId);
        if (!line) throw new ValidationError('Fulfillment contains an item that is not on this requisition.');
        if (line.quantity_approved === null || quantity > amount(line.quantity_approved) - amount(line.quantity_issued)) throw new ValidationError('Issued quantity cannot exceed the approved quantity.');
      }
      const source = await clientGetOrganizationLocation(client, organizationId, String(requisition.from_inventory_location_id), true, true);
      if (!source) throw new NotFoundError('Source inventory location is not active in this organization.');
      for (const issue of data.items) {
        const item = await clientGetOrganizationItem(client, organizationId, issue.itemId, true);
        if (!item) throw new NotFoundError('A requisition item was not found in this organization.');
        const batch = await resolveInventoryBatch(client, organizationId, item, issue.batchId);
        await moveStockInTransaction(client, {
          organizationId, actorAuthUserId: authUserId, actorAppUserId: currentActor.app_user_id,
          item, batch, fromLocationId: String(requisition.from_inventory_location_id), toLocationId: destinationId,
          quantity: issue.quantity, reason: 'Stock requisition fulfillment', referenceType: 'stock_requisition',
          referenceId: requisitionId, transactionType: 'REQUISITION_ISSUE', fefoOverrideReason: issue.fefoOverrideReason,
        });
        await client.query('UPDATE hms.stock_requisition_items SET quantity_issued=quantity_issued+$3 WHERE requisition_id=$1 AND item_id=$2', [requisitionId, issue.itemId, issue.quantity]);
      }
      const refreshed = await client.query<InventoryDbRow>('SELECT COALESCE(SUM(quantity_approved),0) AS approved,COALESCE(SUM(quantity_issued),0) AS issued FROM hms.stock_requisition_items WHERE requisition_id=$1', [requisitionId]);
      const approvedTotal = amount(refreshed.rows[0]?.approved);
      const issuedTotal = amount(refreshed.rows[0]?.issued);
      next = issuedTotal >= approvedTotal ? 'FULFILLED' : 'PARTIALLY_FULFILLED';
      if (!canTransitionRequisition(current, next, items.reduce((sum, line) => sum + amount(line.quantity_issued), 0))) throw new ConflictError(`A requisition cannot transition from ${current} to ${next}.`);
      await client.query('UPDATE hms.stock_requisitions SET status=$2,fulfilled_at=CASE WHEN $2=$3 THEN now() ELSE fulfilled_at END WHERE id=$1', [requisitionId, next, 'FULFILLED']);
    }

    await writeAuditEvent(client, {
      organizationId, authUserId,
      action: `STOCK_REQUISITION_${data.action.toUpperCase()}`,
      entityType: 'stock_requisitions', entityId: requisitionId,
      oldValues: { status: current },
      newValues: { status: next, action: data.action, ...(data.action === 'reject' || data.action === 'cancel' ? { reason: data.reason ?? null } : {}), ...(data.action === 'approve' ? { approvedQuantities: data.items } : {}), ...(data.action === 'fulfill' ? { issuedQuantities: data.items } : {}) },
    });
    return requisitionId;
  });
  return getRequisitionService(organizationId, id);
}
