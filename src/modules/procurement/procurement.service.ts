import type { PoolClient, QueryResultRow } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { receiveStockInTransaction } from '@/modules/inventory/inventory.stock.service';
import { insertBatchForProcurement } from '@/modules/inventory/inventory.catalog.repository';
import {
  canTransitionGoodsReceipt, canTransitionPurchaseOrder, normalizeId,
  parseActionReason, parseGoodsReceiptInput, parseListFilters, parsePurchaseOrderInput,
} from './procurement-rules.mjs';
import type { ProcurementGoodsReceiptInput, ProcurementPurchaseOrderInput } from './procurement-rules.mjs';

type DbRow = QueryResultRow & Record<string, unknown>;
type Actor = { appUserId: string; staffId: string };

function validated<T>(operation: () => T): T {
  try { return operation(); }
  catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(error instanceof Error ? error.message : 'Procurement input is invalid.');
  }
}

function uniqueItems<T extends { itemId?: string; purchaseOrderItemId?: string }>(items: T[], label: string) {
  const identifiers = items.map((item) => item.itemId ?? item.purchaseOrderItemId);
  if (new Set(identifiers).size !== identifiers.length) throw new ValidationError(`${label} cannot contain duplicate Inventory items.`);
}

async function resolveActor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{ app_user_id: string; staff_id: string }>(`
    SELECT u.id AS app_user_id,s.id AS staff_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2
    WHERE u.auth_user_id=$1 AND u.status='active' ORDER BY s.updated_at DESC,s.id LIMIT 1
  `, [auth.userId, auth.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Authenticated staff account is unavailable in this organization.');
  return { appUserId: result.rows[0].app_user_id, staffId: result.rows[0].staff_id };
}

async function withTransaction<T>(auth: AuthContext, work: (client: PoolClient, actor: Actor) => Promise<T>) {
  return transaction(async (client) => work(client, await resolveActor(client, auth)));
}

async function audit(client: PoolClient, auth: AuthContext, action: string, entityType: string, entityId: string,
  oldValues?: unknown, newValues?: unknown, reason?: string) {
  await writeAuditEvent(client, {
    organizationId: auth.organizationId, authUserId: auth.userId, action, entityType, entityId,
    oldValues, newValues, reason,
  });
}

async function getPurchaseOrderWithClient(client: PoolClient, organizationId: string, id: string) {
  const result = await client.query<DbRow>(`
    SELECT po.*,s.name AS supplier_name,s.code AS supplier_code,f.name AS facility_name,d.name AS department_name,
      coalesce(nullif(btrim(created_staff.display_name),''),nullif(btrim(concat_ws(' ',created_staff.first_name,created_staff.last_name)),'')) AS created_by_name,
      coalesce(nullif(btrim(approved_staff.display_name),''),nullif(btrim(concat_ws(' ',approved_staff.first_name,approved_staff.last_name)),'')) AS approved_by_name,
      coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at,i.id) FROM hms.purchase_order_items i
        WHERE i.organization_id=po.organization_id AND i.purchase_order_id=po.id),'[]'::jsonb) AS items
    FROM hms.purchase_orders po
    JOIN hms.suppliers s ON s.organization_id=po.organization_id AND s.id=po.supplier_id
    JOIN hms.facilities f ON f.organization_id=po.organization_id AND f.id=po.facility_id
    LEFT JOIN hms.departments d ON d.facility_id=po.facility_id AND d.id=po.department_id
    LEFT JOIN hms.app_users cu ON cu.id=po.created_by
    LEFT JOIN hms.staff created_staff ON created_staff.user_id=cu.id AND created_staff.organization_id=po.organization_id
    LEFT JOIN hms.app_users au ON au.id=po.approved_by
    LEFT JOIN hms.staff approved_staff ON approved_staff.user_id=au.id AND approved_staff.organization_id=po.organization_id
    WHERE po.organization_id=$1 AND po.id=$2
  `, [organizationId, id]);
  if (!result.rows[0]) throw new NotFoundError('Purchase Order was not found in this organization.');
  const history = await client.query<DbRow>(`
    SELECT action,old_values,new_values,reason,occurred_at
    FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='purchase_order' AND entity_id=$2::uuid
    ORDER BY occurred_at DESC,id DESC LIMIT 30
  `, [organizationId, id]);
  return { ...result.rows[0], history: history.rows };
}

async function validatePurchaseOrderReferences(client: PoolClient, organizationId: string, values: ProcurementPurchaseOrderInput) {
  const supplier = await client.query<{ id: string; status: string }>(
    'SELECT id,status FROM hms.suppliers WHERE organization_id=$1 AND id=$2 FOR SHARE',
    [organizationId, values.supplierId],
  );
  if (!supplier.rows[0]) throw new NotFoundError('Supplier was not found in this organization.');
  if (supplier.rows[0].status !== 'active') throw new ConflictError('Inactive suppliers cannot be used on a new Purchase Order.');
  const facility = await client.query<{ id: string }>(
    'SELECT id FROM hms.facilities WHERE organization_id=$1 AND id=$2 AND active=true',
    [organizationId, values.facilityId],
  );
  if (!facility.rows[0]) throw new NotFoundError('Active facility was not found in this organization.');
  if (values.departmentId) {
    const department = await client.query<{ id: string }>(
      'SELECT id FROM hms.departments WHERE facility_id=$1 AND id=$2 AND active=true',
      [values.facilityId, values.departmentId],
    );
    if (!department.rows[0]) throw new NotFoundError('Active department was not found in the selected facility.');
  }
  uniqueItems(values.items, 'Purchase Order');
  const ids = values.items.map((item) => item.itemId);
  const items = await client.query<{ id: string }>(
    'SELECT id FROM hms.inventory_items WHERE organization_id=$1 AND active=true AND id=ANY($2::uuid[])',
    [organizationId, ids],
  );
  if (items.rowCount !== ids.length) throw new NotFoundError('One or more active Inventory items were not found in this organization.');
}

export async function listPurchaseOrders(auth: AuthContext, params: URLSearchParams) {
  const filters = validated(() => parseListFilters(params));
  const values: unknown[] = [auth.organizationId];
  const where = ['po.organization_id=$1'];
  if (filters.status) { values.push(filters.status); where.push(`po.status=$${values.length}`); }
  if (filters.supplierId) { values.push(filters.supplierId); where.push(`po.supplier_id=$${values.length}`); }
  if (filters.from) { values.push(filters.from); where.push(`po.ordered_at >= $${values.length}::date`); }
  if (filters.to) { values.push(filters.to); where.push(`po.ordered_at < ($${values.length}::date + interval '1 day')`); }
  if (filters.search) { values.push(`%${filters.search}%`); where.push(`(po.po_number ILIKE $${values.length} OR s.name ILIKE $${values.length} OR s.code ILIKE $${values.length})`); }
  const clause = where.join(' AND ');
  const count = await query<{ total: number }>(`SELECT count(*)::int AS total FROM hms.purchase_orders po JOIN hms.suppliers s ON s.id=po.supplier_id WHERE ${clause}`, values);
  const pageValues = [...values, filters.limit, filters.offset];
  const rows = await query<DbRow>(`
    SELECT po.id,po.po_number,po.status,po.ordered_at,po.expected_at,po.currency,po.subtotal,po.discount_amount,po.tax_amount,po.total_amount,
      s.name AS supplier_name,f.name AS facility_name,
      (SELECT count(*)::int FROM hms.purchase_order_items poi WHERE poi.purchase_order_id=po.id) AS item_count,
      (SELECT count(*)::int FROM hms.goods_receipts gr WHERE gr.purchase_order_id=po.id AND gr.status='posted') AS receipt_count
    FROM hms.purchase_orders po JOIN hms.suppliers s ON s.id=po.supplier_id
    JOIN hms.facilities f ON f.id=po.facility_id WHERE ${clause}
    ORDER BY po.ordered_at DESC,po.id DESC LIMIT $${pageValues.length-1} OFFSET $${pageValues.length}
  `, pageValues);
  return { items: rows.rows, total: count.rows[0]?.total ?? 0, limit: filters.limit, offset: filters.offset };
}

export async function getPurchaseOrder(auth: AuthContext, rawId: string) {
  const id = validated(() => normalizeId(rawId, 'Purchase Order identifier'));
  return getPurchaseOrderWithClient({ query } as unknown as PoolClient, auth.organizationId, id);
}

export async function createPurchaseOrder(auth: AuthContext, input: unknown) {
  const values = validated(() => parsePurchaseOrderInput(input)) as ProcurementPurchaseOrderInput;
  uniqueItems(values.items, 'Purchase Order');
  return withTransaction(auth, async (client, actor) => {
    await validatePurchaseOrderReferences(client, auth.organizationId, values);
    const inserted = await client.query<{ id: string; po_number: string }>(`
      INSERT INTO hms.purchase_orders(
        organization_id,facility_id,department_id,supplier_id,po_number,status,ordered_at,expected_at,
        currency,subtotal,discount_amount,tax_amount,total_amount,created_by,notes
      ) VALUES($1,$2,$3,$4,hms.next_procurement_document_number($1,'PO'),'draft',coalesce($5::timestamptz,now()),$6::date,$7,0,0,0,0,$8,$9)
      RETURNING id,po_number
    `, [auth.organizationId, values.facilityId, values.departmentId, values.supplierId,
      values.orderedAt, values.expectedAt, values.currency ?? 'USD', actor.appUserId, values.notes]);
    const po = inserted.rows[0];
    for (const item of values.items) {
      await client.query(`
        INSERT INTO hms.purchase_order_items(organization_id,purchase_order_id,item_id,quantity,unit_cost,discount_amount,tax_amount,line_total)
        VALUES($1,$2,$3,$4::numeric,$5::numeric,$6::numeric,$7::numeric,0)
      `, [auth.organizationId, po.id, item.itemId, item.quantity, item.unitCost, item.discountAmount, item.taxAmount]);
    }
    await audit(client, auth, 'purchase_order.created', 'purchase_order', po.id, undefined, { poNumber: po.po_number, status: 'draft', itemCount: values.items.length });
    return getPurchaseOrderWithClient(client, auth.organizationId, po.id);
  });
}

export async function updatePurchaseOrder(auth: AuthContext, rawId: string, input: unknown) {
  const id = validated(() => normalizeId(rawId, 'Purchase Order identifier'));
  const patch = validated(() => parsePurchaseOrderInput(input, { partial: true }));
  if (patch.items) uniqueItems(patch.items, 'Purchase Order');
  if (!Object.keys(patch).length) throw new ValidationError('At least one draft Purchase Order field must be provided.');
  return withTransaction(auth, async (client) => {
    const selected = await client.query<DbRow>('SELECT * FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE', [auth.organizationId, id]);
    const existing = selected.rows[0];
    if (!existing) throw new NotFoundError('Purchase Order was not found in this organization.');
    if (existing.status !== 'draft') throw new ConflictError('Only a draft Purchase Order can be edited.');
    const next = {
      supplierId: patch.supplierId ?? String(existing.supplier_id),
      facilityId: patch.facilityId ?? String(existing.facility_id),
      departmentId: Object.hasOwn(patch, 'departmentId') ? patch.departmentId ?? null : existing.department_id as string | null,
      items: patch.items ?? [],
    } as ProcurementPurchaseOrderInput;
    if (patch.items || patch.supplierId || patch.facilityId) {
      const currentItems = patch.items ?? (await client.query<{ item_id: string; quantity: string; unit_cost: string; discount_amount: string; tax_amount: string }>(
        'SELECT item_id,quantity::text,unit_cost::text,discount_amount::text,tax_amount::text FROM hms.purchase_order_items WHERE purchase_order_id=$1 ORDER BY id', [id],
      )).rows.map((row) => ({ itemId: row.item_id, quantity: row.quantity, unitCost: row.unit_cost, discountAmount: row.discount_amount, taxAmount: row.tax_amount }));
      await validatePurchaseOrderReferences(client, auth.organizationId, { ...next, items: currentItems } as ProcurementPurchaseOrderInput);
    }
    const assignments: string[] = [];
    const params: unknown[] = [auth.organizationId, id];
    const mappings: Record<string, string> = {
      supplierId: 'supplier_id', facilityId: 'facility_id', departmentId: 'department_id',
      orderedAt: 'ordered_at', expectedAt: 'expected_at', currency: 'currency', notes: 'notes',
    };
    for (const [key, column] of Object.entries(mappings)) {
      if (!Object.hasOwn(patch, key)) continue;
      params.push(patch[key as keyof typeof patch]);
      const cast = key === 'orderedAt' ? '::timestamptz' : key === 'expectedAt' ? '::date' : '';
      assignments.push(`${column}=$${params.length}${cast}`);
    }
    if (assignments.length) {
      await client.query(`UPDATE hms.purchase_orders SET ${assignments.join(',')} WHERE organization_id=$1 AND id=$2`, params);
    }
    if (patch.items) {
      await client.query('DELETE FROM hms.purchase_order_items WHERE organization_id=$1 AND purchase_order_id=$2', [auth.organizationId, id]);
      for (const item of patch.items) {
        await client.query(`INSERT INTO hms.purchase_order_items(organization_id,purchase_order_id,item_id,quantity,unit_cost,discount_amount,tax_amount,line_total)
          VALUES($1,$2,$3,$4::numeric,$5::numeric,$6::numeric,$7::numeric,0)`,
        [auth.organizationId, id, item.itemId, item.quantity, item.unitCost, item.discountAmount, item.taxAmount]);
      }
    }
    await audit(client, auth, 'purchase_order.updated', 'purchase_order', id,
      { status: existing.status, totalAmount: String(existing.total_amount) },
      { changedFields: Object.keys(patch).sort() });
    return getPurchaseOrderWithClient(client, auth.organizationId, id);
  });
}

export async function performPurchaseOrderAction(auth: AuthContext, rawId: string, action: 'submit'|'approve'|'reject'|'cancel', input: unknown) {
  const id = validated(() => normalizeId(rawId, 'Purchase Order identifier'));
  const reason = action === 'reject' || action === 'cancel' ? validated(() => parseActionReason(input, action === 'reject' ? 'Rejection reason' : 'Cancellation reason')) : null;
  return withTransaction(auth, async (client, actor) => {
    const selected = await client.query<DbRow>('SELECT * FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE', [auth.organizationId,id]);
    const existing = selected.rows[0];
    if (!existing) throw new NotFoundError('Purchase Order was not found in this organization.');
    if (!canTransitionPurchaseOrder(String(existing.status), action)) throw new ConflictError(`Purchase Order cannot be ${action}d from status ${String(existing.status)}.`);
    const itemCount = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM hms.purchase_order_items WHERE organization_id=$1 AND purchase_order_id=$2', [auth.organizationId,id]);
    if (action === 'submit') {
      if (!itemCount.rows[0]?.count) throw new ConflictError('A Purchase Order must contain at least one item before submission.');
      const supplier = await client.query<{ status: string }>('SELECT status FROM hms.suppliers WHERE organization_id=$1 AND id=$2 FOR SHARE', [auth.organizationId,existing.supplier_id]);
      if (supplier.rows[0]?.status !== 'active') throw new ConflictError('An inactive Supplier cannot be submitted on a new Purchase Order.');
      await client.query(`UPDATE hms.purchase_orders SET status='submitted',submitted_by_user_id=$3,submitted_at=now() WHERE organization_id=$1 AND id=$2`, [auth.organizationId,id,actor.appUserId]);
    } else if (action === 'approve') {
      await client.query(`UPDATE hms.purchase_orders SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`, [auth.organizationId,id,actor.appUserId]);
    } else if (action === 'reject') {
      await client.query(`UPDATE hms.purchase_orders SET status='rejected',rejected_by_user_id=$3,rejected_at=now(),rejection_reason=$4 WHERE organization_id=$1 AND id=$2`, [auth.organizationId,id,actor.appUserId,reason]);
    } else {
      await client.query(`UPDATE hms.purchase_orders SET status='cancelled',cancelled_by_user_id=$3,cancelled_at=now(),cancellation_reason=$4 WHERE organization_id=$1 AND id=$2`, [auth.organizationId,id,actor.appUserId,reason]);
    }
    const event = `purchase_order.${action === 'submit' ? 'submitted' : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled'}`;
    await audit(client, auth, event, 'purchase_order', id, { status: existing.status }, { status: action === 'submit' ? 'submitted' : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled' }, reason ?? undefined);
    return getPurchaseOrderWithClient(client, auth.organizationId, id);
  });
}

async function getGoodsReceiptWithClient(client: PoolClient, organizationId: string, id: string) {
  const result = await client.query<DbRow>(`
    SELECT gr.*,po.po_number,s.name AS supplier_name,il.name AS location_name,f.name AS facility_name,
      coalesce((SELECT jsonb_agg(to_jsonb(gri) ORDER BY gri.id) FROM hms.goods_receipt_items gri WHERE gri.organization_id=gr.organization_id AND gri.goods_receipt_id=gr.id),'[]'::jsonb) AS items
    FROM hms.goods_receipts gr JOIN hms.purchase_orders po ON po.organization_id=gr.organization_id AND po.id=gr.purchase_order_id
    JOIN hms.suppliers s ON s.organization_id=gr.organization_id AND s.id=gr.supplier_id
    JOIN hms.inventory_locations il ON il.id=gr.inventory_location_id JOIN hms.facilities f ON f.id=il.facility_id
    WHERE gr.organization_id=$1 AND gr.id=$2
  `, [organizationId,id]);
  if (!result.rows[0]) throw new NotFoundError('Goods Receipt was not found in this organization.');
  const history = await client.query<DbRow>(`SELECT action,old_values,new_values,reason,occurred_at FROM hms.audit_logs
    WHERE organization_id=$1 AND entity_type='goods_receipt' AND entity_id=$2::uuid ORDER BY occurred_at DESC,id DESC LIMIT 30`, [organizationId,id]);
  return { ...result.rows[0], history: history.rows };
}

async function validateReceiptItems(client: PoolClient, organizationId: string, purchaseOrderId: string,
  locationId: string, items: ProcurementGoodsReceiptInput['items'], checkCurrentOutstanding: boolean) {
  uniqueItems(items.map((item) => ({ purchaseOrderItemId: item.purchaseOrderItemId })), 'Goods Receipt');
  const po = await client.query<DbRow>(`SELECT * FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [organizationId,purchaseOrderId]);
  if (!po.rows[0]) throw new NotFoundError('Purchase Order was not found in this organization.');
  if (!['approved','partially_received'].includes(String(po.rows[0].status))) throw new ConflictError('Goods Receipts require an approved Purchase Order that is not fully received.');
  const location = await client.query<DbRow>(`SELECT il.id,il.facility_id,f.organization_id FROM hms.inventory_locations il
    JOIN hms.facilities f ON f.id=il.facility_id WHERE il.id=$1 AND il.active=true`, [locationId]);
  if (!location.rows[0] || location.rows[0].organization_id !== organizationId || location.rows[0].facility_id !== po.rows[0].facility_id) {
    throw new NotFoundError('Active Inventory location was not found in the Purchase Order facility.');
  }
  for (const line of items) {
    const found = await client.query<DbRow>(`SELECT poi.id,poi.item_id,poi.quantity::text,poi.quantity_received::text,
      i.track_batch,i.track_expiry,i.active
      FROM hms.purchase_order_items poi JOIN hms.inventory_items i ON i.organization_id=poi.organization_id AND i.id=poi.item_id
      WHERE poi.organization_id=$1 AND poi.purchase_order_id=$2 AND poi.id=$3 ${checkCurrentOutstanding ? 'FOR UPDATE OF poi' : ''}`,
    [organizationId,purchaseOrderId,line.purchaseOrderItemId]);
    const item = found.rows[0];
    if (!item || item.active !== true) throw new NotFoundError('Goods Receipt line does not match an active Inventory item on the Purchase Order.');
    if ((item.track_batch === true || item.track_expiry === true) && (line.quantityReceived !== '0.000' && !line.batchNumber)) {
      throw new ValidationError('A batch number is required for accepted quantity on this tracked Inventory item.');
    }
    if (item.track_expiry === true && line.quantityReceived !== '0.000' && !line.expiryDate) {
      throw new ValidationError('An expiry date is required for accepted quantity on this expiry-tracked item.');
    }
    if (checkCurrentOutstanding) {
      const outstanding = await client.query<{ remaining: string }>(`SELECT (quantity-quantity_received)::text AS remaining
        FROM hms.purchase_order_items WHERE organization_id=$1 AND id=$2`, [organizationId,line.purchaseOrderItemId]);
      const prior = BigInt(String(item.quantity_received).replace('.','').padEnd(String(item.quantity_received).includes('.') ? String(item.quantity_received).split('.')[0].length+3 : String(item.quantity_received).length+3,'0'));
      const received = BigInt(line.quantityReceived.replace('.','').padEnd(line.quantityReceived.split('.')[0].length+3,'0'));
      const ordered = BigInt(String(item.quantity).replace('.','').padEnd(String(item.quantity).includes('.') ? String(item.quantity).split('.')[0].length+3 : String(item.quantity).length+3,'0'));
      if (prior + received > ordered) throw new ConflictError('Accepted quantity exceeds the remaining ordered quantity for a Purchase Order item.');
      void outstanding;
    }
  }
  return po.rows[0];
}

async function replaceReceiptItems(client: PoolClient, organizationId: string, receiptId: string,
  purchaseOrderId: string, values: ProcurementGoodsReceiptInput) {
  await client.query('DELETE FROM hms.goods_receipt_items WHERE organization_id=$1 AND goods_receipt_id=$2', [organizationId,receiptId]);
  for (const line of values.items) {
    const poItem = await client.query<{ item_id: string; unit_cost: string }>(
      'SELECT item_id,unit_cost::text FROM hms.purchase_order_items WHERE organization_id=$1 AND purchase_order_id=$2 AND id=$3',
      [organizationId,purchaseOrderId,line.purchaseOrderItemId],
    );
    if (!poItem.rows[0]) throw new NotFoundError('Purchase Order item was not found.');
    await client.query(`INSERT INTO hms.goods_receipt_items(
      organization_id,goods_receipt_id,purchase_order_item_id,item_id,quantity_received,quantity_rejected,
      unit_cost,rejection_reason,batch_number,lot_number,manufactured_date,expiry_date
    ) VALUES($1,$2,$3,$4,$5::numeric,$6::numeric,$7::numeric,$8,$9,$10,$11::date,$12::date)`,
    [organizationId,receiptId,line.purchaseOrderItemId,poItem.rows[0].item_id,line.quantityReceived,line.quantityRejected,
      poItem.rows[0].unit_cost,line.rejectionReason,line.batchNumber,line.lotNumber,line.manufacturedDate,line.expiryDate]);
  }
}

export async function listGoodsReceipts(auth: AuthContext, params: URLSearchParams) {
  const filters = validated(() => parseListFilters(params,'goods-receipt'));
  const values: unknown[] = [auth.organizationId]; const where=['gr.organization_id=$1'];
  if (filters.status) { values.push(filters.status); where.push(`gr.status=$${values.length}`); }
  if (filters.supplierId) { values.push(filters.supplierId); where.push(`gr.supplier_id=$${values.length}`); }
  if (filters.from) { values.push(filters.from); where.push(`gr.received_at >= $${values.length}::date`); }
  if (filters.to) { values.push(filters.to); where.push(`gr.received_at < ($${values.length}::date + interval '1 day')`); }
  if (filters.search) { values.push(`%${filters.search}%`); where.push(`(gr.receipt_number ILIKE $${values.length} OR po.po_number ILIKE $${values.length} OR s.name ILIKE $${values.length})`); }
  const clause=where.join(' AND ');
  const count=await query<{ total:number }>(`SELECT count(*)::int total FROM hms.goods_receipts gr JOIN hms.purchase_orders po ON po.id=gr.purchase_order_id JOIN hms.suppliers s ON s.id=gr.supplier_id WHERE ${clause}`,values);
  const pageValues=[...values,filters.limit,filters.offset];
  const rows=await query<DbRow>(`SELECT gr.id,gr.receipt_number,gr.status,gr.received_at,gr.posted_at,po.po_number,s.name supplier_name,il.name location_name,
    (SELECT count(*)::int FROM hms.goods_receipt_items gri WHERE gri.goods_receipt_id=gr.id) item_count,
    (SELECT coalesce(sum(gri.quantity_received),0)::text FROM hms.goods_receipt_items gri WHERE gri.goods_receipt_id=gr.id) accepted_quantity
    FROM hms.goods_receipts gr JOIN hms.purchase_orders po ON po.id=gr.purchase_order_id JOIN hms.suppliers s ON s.id=gr.supplier_id
    JOIN hms.inventory_locations il ON il.id=gr.inventory_location_id WHERE ${clause}
    ORDER BY gr.received_at DESC,gr.id DESC LIMIT $${pageValues.length-1} OFFSET $${pageValues.length}`,pageValues);
  return {items:rows.rows,total:count.rows[0]?.total??0,limit:filters.limit,offset:filters.offset};
}

export async function getGoodsReceipt(auth: AuthContext, rawId: string) {
  const id=validated(()=>normalizeId(rawId,'Goods Receipt identifier'));
  return getGoodsReceiptWithClient({query} as unknown as PoolClient,auth.organizationId,id);
}

export async function createGoodsReceipt(auth: AuthContext, input: unknown) {
  const values=validated(()=>parseGoodsReceiptInput(input)) as ProcurementGoodsReceiptInput;
  return withTransaction(auth,async(client,actor)=>{
    const po=await validateReceiptItems(client,auth.organizationId,values.purchaseOrderId,values.locationId,values.items,true);
    const inserted=await client.query<{id:string;receipt_number:string}>(`INSERT INTO hms.goods_receipts(
      organization_id,purchase_order_id,supplier_id,inventory_location_id,receipt_number,status,
      received_by_user_id,received_at,created_by_user_id,notes
    ) VALUES($1,$2,$3,$4,hms.next_procurement_document_number($1,'GR'),'draft',$5,now(),$5,$6) RETURNING id,receipt_number`,
    [auth.organizationId,values.purchaseOrderId,po.supplier_id,values.locationId,actor.appUserId,values.notes]);
    await replaceReceiptItems(client,auth.organizationId,inserted.rows[0].id,values.purchaseOrderId,values);
    await audit(client,auth,'goods_receipt.created','goods_receipt',inserted.rows[0].id,undefined,{receiptNumber:inserted.rows[0].receipt_number,status:'draft',purchaseOrderId:values.purchaseOrderId,itemCount:values.items.length});
    return getGoodsReceiptWithClient(client,auth.organizationId,inserted.rows[0].id);
  });
}

export async function updateGoodsReceipt(auth: AuthContext, rawId: string, input: unknown) {
  const id=validated(()=>normalizeId(rawId,'Goods Receipt identifier'));
  const patch=validated(()=>parseGoodsReceiptInput(input,{partial:true}));
  if (!Object.keys(patch).length) throw new ValidationError('At least one draft Goods Receipt field must be provided.');
  return withTransaction(auth,async(client)=>{
    const selected=await client.query<DbRow>('SELECT * FROM hms.goods_receipts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[auth.organizationId,id]);
    const existing=selected.rows[0];
    if(!existing) throw new NotFoundError('Goods Receipt was not found in this organization.');
    if(existing.status!=='draft') throw new ConflictError('Only a draft Goods Receipt can be edited.');
    const poId=patch.purchaseOrderId??String(existing.purchase_order_id);
    const locationId=patch.locationId??String(existing.inventory_location_id);
    const items=patch.items??(await client.query<DbRow>(`SELECT purchase_order_item_id,item_id,quantity_received::text,quantity_rejected::text,rejection_reason,batch_number,lot_number,manufactured_date::text,expiry_date::text
      FROM hms.goods_receipt_items WHERE organization_id=$1 AND goods_receipt_id=$2 ORDER BY id`,[auth.organizationId,id])).rows.map((row)=>({
        purchaseOrderItemId:String(row.purchase_order_item_id),quantityReceived:String(row.quantity_received),quantityRejected:String(row.quantity_rejected),
        rejectionReason:row.rejection_reason as string|null,batchNumber:row.batch_number as string|null,lotNumber:row.lot_number as string|null,
        manufacturedDate:row.manufactured_date as string|null,expiryDate:row.expiry_date as string|null,
      }));
    const po=await validateReceiptItems(client,auth.organizationId,poId,locationId,items,true);
    if(patch.purchaseOrderId || patch.items) await client.query(`UPDATE hms.goods_receipts SET purchase_order_id=$3,supplier_id=$4 WHERE organization_id=$1 AND id=$2`,[auth.organizationId,id,poId,po.supplier_id]);
    if(patch.locationId) await client.query('UPDATE hms.goods_receipts SET inventory_location_id=$3 WHERE organization_id=$1 AND id=$2',[auth.organizationId,id,locationId]);
    if(Object.hasOwn(patch,'notes')) await client.query('UPDATE hms.goods_receipts SET notes=$3 WHERE organization_id=$1 AND id=$2',[auth.organizationId,id,patch.notes]);
    if(patch.items) await replaceReceiptItems(client,auth.organizationId,id,poId,{purchaseOrderId:poId,locationId,notes:patch.notes,items:patch.items} as ProcurementGoodsReceiptInput);
    await audit(client,auth,'goods_receipt.updated','goods_receipt',id,{status:existing.status},{changedFields:Object.keys(patch).sort()});
    return getGoodsReceiptWithClient(client,auth.organizationId,id);
  });
}

export async function postGoodsReceipt(auth: AuthContext, rawId: string) {
  const id=validated(()=>normalizeId(rawId,'Goods Receipt identifier'));
  return withTransaction(auth,async(client,actor)=>{
    // Lock the shared order first; every receipt for it uses the same lock order.
    const initial=await client.query<{purchase_order_id:string}>('SELECT purchase_order_id FROM hms.goods_receipts WHERE organization_id=$1 AND id=$2',[auth.organizationId,id]);
    if(!initial.rows[0]) throw new NotFoundError('Goods Receipt was not found in this organization.');
    const poResult=await client.query<DbRow>('SELECT * FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE',[auth.organizationId,initial.rows[0].purchase_order_id]);
    const po=poResult.rows[0];
    if(!po) throw new NotFoundError('Purchase Order was not found in this organization.');
    const selected=await client.query<DbRow>('SELECT * FROM hms.goods_receipts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[auth.organizationId,id]);
    const receipt=selected.rows[0];
    if(receipt.status==='posted') return getGoodsReceiptWithClient(client,auth.organizationId,id);
    if(!canTransitionGoodsReceipt(String(receipt.status),'post')) throw new ConflictError('Only a draft Goods Receipt can be posted.');
    if(!['approved','partially_received'].includes(String(po.status))) throw new ConflictError('The Purchase Order is not approved for receiving.');
    const lines=await client.query<DbRow>(`SELECT gri.*,poi.quantity::text AS ordered_quantity,poi.quantity_received::text AS prior_quantity,
      i.track_batch,i.track_expiry,i.active AS item_active
      FROM hms.goods_receipt_items gri JOIN hms.purchase_order_items poi ON poi.organization_id=gri.organization_id AND poi.id=gri.purchase_order_item_id
      JOIN hms.inventory_items i ON i.organization_id=gri.organization_id AND i.id=gri.item_id
      WHERE gri.organization_id=$1 AND gri.goods_receipt_id=$2 ORDER BY gri.id FOR UPDATE OF gri,poi`,[auth.organizationId,id]);
    if(!lines.rows.length) throw new ConflictError('A Goods Receipt must have at least one item before posting.');
    let acceptedCount=0;
    for(const line of lines.rows){
      if(line.item_active!==true) throw new ConflictError('An inactive Inventory item cannot be received.');
      const quantity=String(line.quantity_received);
      const prior=String(line.prior_quantity);
      const ordered=String(line.ordered_quantity);
      const milli=(value:string)=>{const [whole,fraction='']=value.split('.');return BigInt(whole)*BigInt(1000)+BigInt(fraction.padEnd(3,'0').slice(0,3));};
      if(milli(prior)+milli(quantity)>milli(ordered)) throw new ConflictError('Accepted quantity exceeds the remaining ordered quantity.');
      if(line.track_batch===true||line.track_expiry===true){
        if(quantity!=='0'&&quantity!=='0.000'&&!line.batch_number) throw new ValidationError('A batch number is required for this tracked item.');
        if(line.track_expiry===true&&quantity!=='0'&&quantity!=='0.000'&&!line.expiry_date) throw new ValidationError('An expiry date is required for this item.');
      }
      let batchId:string|null=null;
      const acceptedMilli=milli(quantity);
      if(acceptedMilli>BigInt(0)){
        if(line.batch_number||line.lot_number||line.expiry_date||line.manufactured_date){
          const existingBatch=await client.query<DbRow>(`SELECT *,unit_cost=$5::numeric AS same_unit_cost FROM hms.inventory_batches WHERE item_id=$1 AND supplier_id=$2
            AND batch_number IS NOT DISTINCT FROM $3 AND lot_number IS NOT DISTINCT FROM $4 FOR UPDATE`,
          [line.item_id,receipt.supplier_id,line.batch_number,line.lot_number,line.unit_cost]);
          if(existingBatch.rows[0]){
            const batch=existingBatch.rows[0];
            if(batch.same_unit_cost!==true||String(batch.expiry_date??'').slice(0,10)!==String(line.expiry_date??'').slice(0,10)
              ||String(batch.manufactured_date??'').slice(0,10)!==String(line.manufactured_date??'').slice(0,10)){
              throw new ConflictError('The Inventory batch number already exists with different dates.');
            }
            batchId=String(batch.id);
          }else{
            const batch=await insertBatchForProcurement(client,{
              itemId:String(line.item_id),supplierId:String(receipt.supplier_id),batchNumber:line.batch_number as string|null,
              lotNumber:line.lot_number as string|null,manufacturedDate:line.manufactured_date as string|null,
              expiryDate:line.expiry_date as string|null,unitCost:String(line.unit_cost),
            });
            batchId=String(batch.id);
          }
          await client.query('UPDATE hms.goods_receipt_items SET batch_id=$3 WHERE organization_id=$1 AND id=$2',[auth.organizationId,line.id,batchId]);
        }
        await receiveStockInTransaction(client,{
          organizationId:auth.organizationId,authUserId:auth.userId,itemId:String(line.item_id),locationId:String(receipt.inventory_location_id),
          batchId,quantity,unitCost:String(line.unit_cost),referenceType:'procurement_receipt_item',referenceId:String(line.id),
          reason:`Goods Receipt ${String(receipt.receipt_number)}`,
        });
        acceptedCount++;
      }
    }
    await client.query(`UPDATE hms.goods_receipts SET status='posted',posted_by_user_id=$3,posted_at=now() WHERE organization_id=$1 AND id=$2`,[auth.organizationId,id,actor.appUserId]);
    if(acceptedCount>0){
      await client.query(`UPDATE hms.purchase_order_items poi SET quantity_received=coalesce((
        SELECT sum(gri.quantity_received) FROM hms.goods_receipt_items gri JOIN hms.goods_receipts gr ON gr.id=gri.goods_receipt_id
        WHERE gr.status='posted' AND gri.purchase_order_item_id=poi.id
      ),0) WHERE poi.organization_id=$1 AND poi.purchase_order_id=$2`,[auth.organizationId,po.id]);
      const completion=await client.query<{all_received:boolean;some_received:boolean}>(`SELECT bool_and(quantity_received>=quantity) AS all_received,
        bool_or(quantity_received>0) AS some_received FROM hms.purchase_order_items WHERE organization_id=$1 AND purchase_order_id=$2`,[auth.organizationId,po.id]);
      const nextStatus=completion.rows[0]?.all_received?'received':completion.rows[0]?.some_received?'partially_received':'approved';
      if(nextStatus!==po.status) await client.query('UPDATE hms.purchase_orders SET status=$3 WHERE organization_id=$1 AND id=$2',[auth.organizationId,po.id,nextStatus]);
    }
    await audit(client,auth,'goods_receipt.posted','goods_receipt',id,{status:'draft'},{status:'posted',purchaseOrderId:po.id,acceptedLineCount:acceptedCount});
    return getGoodsReceiptWithClient(client,auth.organizationId,id);
  });
}

export async function cancelGoodsReceipt(auth: AuthContext, rawId: string, input: unknown) {
  const id=validated(()=>normalizeId(rawId,'Goods Receipt identifier'));
  const reason=validated(()=>parseActionReason(input,'Cancellation reason'));
  return withTransaction(auth,async(client,actor)=>{
    const row=await client.query<DbRow>('SELECT * FROM hms.goods_receipts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[auth.organizationId,id]);
    const receipt=row.rows[0];
    if(!receipt) throw new NotFoundError('Goods Receipt was not found in this organization.');
    if(!canTransitionGoodsReceipt(String(receipt.status),'cancel')) throw new ConflictError('Only a draft Goods Receipt can be cancelled; posted stock movements are immutable.');
    await client.query(`UPDATE hms.goods_receipts SET status='cancelled',cancelled_by_user_id=$3,cancelled_at=now(),cancellation_reason=$4 WHERE organization_id=$1 AND id=$2`,[auth.organizationId,id,actor.appUserId,reason]);
    await audit(client,auth,'goods_receipt.cancelled','goods_receipt',id,{status:'draft'},{status:'cancelled'},reason);
    return getGoodsReceiptWithClient(client,auth.organizationId,id);
  });
}

export async function getProcurementSummary(auth:AuthContext){
  const [po,gr,stock]=await Promise.all([
    query<DbRow>(`SELECT count(*)::int total,count(*) FILTER(WHERE status='draft')::int draft,count(*) FILTER(WHERE status='submitted')::int submitted,
      count(*) FILTER(WHERE status='approved')::int approved,count(*) FILTER(WHERE status='partially_received')::int partially_received,
      count(*) FILTER(WHERE status='received')::int received,count(*) FILTER(WHERE status='rejected')::int rejected,count(*) FILTER(WHERE status='cancelled')::int cancelled,
      coalesce(sum(total_amount) FILTER(WHERE status IN('approved','partially_received')),0)::text awaiting_receipt_value
      FROM hms.purchase_orders WHERE organization_id=$1`,[auth.organizationId]),
    query<DbRow>(`SELECT count(*)::int total,count(*) FILTER(WHERE status='draft')::int draft,count(*) FILTER(WHERE status='posted')::int posted,count(*) FILTER(WHERE status='cancelled')::int cancelled
      FROM hms.goods_receipts WHERE organization_id=$1`,[auth.organizationId]),
    query<DbRow>(`SELECT count(*)::int active_item_count FROM hms.inventory_items WHERE organization_id=$1 AND active=true`,[auth.organizationId]),
  ]);
  return {purchaseOrders:po.rows[0],goodsReceipts:gr.rows[0],inventory:{activeItemCount:stock.rows[0]?.active_item_count??0}};
}

export async function getProcurementLookups(auth:AuthContext){
  const [suppliers,facilities,departments,items,locations]=await Promise.all([
    query<DbRow>(`SELECT id,code,name,status FROM hms.suppliers WHERE organization_id=$1 AND status='active' ORDER BY lower(name),id`,[auth.organizationId]),
    query<DbRow>(`SELECT id,code,name FROM hms.facilities WHERE organization_id=$1 AND active=true ORDER BY name,id`,[auth.organizationId]),
    query<DbRow>(`SELECT d.id,d.facility_id,d.code,d.name FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE f.organization_id=$1 AND d.active=true ORDER BY d.name,d.id`,[auth.organizationId]),
    query<DbRow>(`SELECT id,code,name,unit_of_measure,track_batch,track_expiry FROM hms.inventory_items WHERE organization_id=$1 AND active=true ORDER BY name,id`,[auth.organizationId]),
    query<DbRow>(`SELECT il.id,il.facility_id,il.name,il.code FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id WHERE f.organization_id=$1 AND il.active=true ORDER BY f.name,il.name`,[auth.organizationId]),
  ]);
  return {suppliers:suppliers.rows,facilities:facilities.rows,departments:departments.rows,items:items.rows,locations:locations.rows};
}
