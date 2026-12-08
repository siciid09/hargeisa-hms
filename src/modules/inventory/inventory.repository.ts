import type { PoolClient } from 'pg';
import { query } from '@/lib/database';
import type { InventoryDbRow, InventorySearchPage } from './inventory.types';

type SqlValue = string | number | boolean | null | undefined;

function pagination(input: InventorySearchPage) {
  return [input.limit, input.offset];
}

export async function listItems(organizationId: string, input: InventorySearchPage) {
  const filters: Array<[string, SqlValue]> = [
    ['(i.code ILIKE ? OR i.name ILIKE ? OR COALESCE(i.category, \'\') ILIKE ? OR COALESCE(m.generic_name, \'\') ILIKE ?)', input.q ? `%${input.q}%` : undefined],
    ['i.item_type = ?', input.itemType],
    ['i.category ILIKE ?', input.category ? `%${input.category}%` : undefined],
    ['i.active = ?', input.active],
    ['(i.medication_id IS NOT NULL) = ?', input.medicationLinked],
  ];
  // The search clause has four placeholders sharing the same value.
  const whereParts = ['i.organization_id = $1'];
  const params: SqlValue[] = [organizationId];
  if (input.q) {
    params.push(`%${input.q}%`);
    const p = `$${params.length}`;
    whereParts.push(`(i.code ILIKE ${p} OR i.name ILIKE ${p} OR COALESCE(i.category, '') ILIKE ${p} OR COALESCE(m.generic_name, '') ILIKE ${p})`);
  }
  for (const [clause, value] of filters.slice(1)) {
    if (value === undefined) continue;
    params.push(value);
    whereParts.push(clause.replace('?', `$${params.length}`));
  }
  const where = whereParts.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total
    FROM hms.inventory_items i
    LEFT JOIN hms.medications m ON m.id = i.medication_id AND m.organization_id = i.organization_id
    WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT i.*,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_on_hand ELSE 0 END), 0) AS total_on_hand,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_reserved ELSE 0 END), 0) AS total_reserved,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_on_hand - sb.quantity_reserved ELSE 0 END), 0) AS total_available
    FROM hms.inventory_items i
    LEFT JOIN hms.medications m ON m.id = i.medication_id AND m.organization_id = i.organization_id
    LEFT JOIN hms.stock_balances sb ON sb.item_id = i.id
    LEFT JOIN hms.inventory_locations sil ON sil.id = sb.inventory_location_id
    LEFT JOIN hms.facilities sf ON sf.id = sil.facility_id AND sf.organization_id = i.organization_id
    WHERE ${where}
    GROUP BY i.id, m.generic_name, m.brand_name
    ORDER BY i.name, i.code
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function getItem(organizationId: string, itemId: string) {
  const result = await query<InventoryDbRow>(`
    SELECT i.*,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_on_hand ELSE 0 END), 0) AS total_on_hand,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_reserved ELSE 0 END), 0) AS total_reserved,
      COALESCE(SUM(CASE WHEN sf.id IS NOT NULL THEN sb.quantity_on_hand - sb.quantity_reserved ELSE 0 END), 0) AS total_available
    FROM hms.inventory_items i
    LEFT JOIN hms.medications m ON m.id = i.medication_id AND m.organization_id = i.organization_id
    LEFT JOIN hms.stock_balances sb ON sb.item_id = i.id
    LEFT JOIN hms.inventory_locations sil ON sil.id = sb.inventory_location_id
    LEFT JOIN hms.facilities sf ON sf.id = sil.facility_id AND sf.organization_id = i.organization_id
    WHERE i.id = $1 AND i.organization_id = $2
    GROUP BY i.id, m.generic_name, m.brand_name
    LIMIT 1
  `, [itemId, organizationId]);
  return result.rows[0] ?? null;
}

export async function listLocations(organizationId: string, input: InventorySearchPage) {
  const conditions = ['f.organization_id = $1'];
  const params: SqlValue[] = [organizationId];
  if (input.q) { params.push(`%${input.q}%`); const p = `$${params.length}`; conditions.push(`(il.name ILIKE ${p} OR COALESCE(il.code,'') ILIKE ${p} OR f.name ILIKE ${p} OR COALESCE(l.name,'') ILIKE ${p} OR COALESCE(d.name,'') ILIKE ${p})`); }
  if (input.facilityId) { params.push(input.facilityId); conditions.push(`il.facility_id = $${params.length}`); }
  if (input.departmentId) { params.push(input.departmentId); conditions.push(`il.department_id = $${params.length}`); }
  if (input.active !== undefined) { params.push(input.active); conditions.push(`il.active = $${params.length}`); }
  const where = conditions.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total FROM hms.inventory_locations il
    JOIN hms.facilities f ON f.id = il.facility_id
    LEFT JOIN hms.locations l ON l.id = il.location_id AND l.facility_id = il.facility_id
    LEFT JOIN hms.departments d ON d.id = il.department_id AND d.facility_id = il.facility_id
    WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT il.*, f.name AS facility_name, l.name AS location_name, d.name AS department_name,
      COALESCE(SUM(CASE WHEN scoped_item.id IS NOT NULL THEN sb.quantity_on_hand ELSE 0 END), 0) AS total_on_hand,
      COALESCE(SUM(CASE WHEN scoped_item.id IS NOT NULL THEN sb.quantity_reserved ELSE 0 END), 0) AS total_reserved,
      COALESCE(SUM(CASE WHEN scoped_item.id IS NOT NULL THEN sb.quantity_on_hand - sb.quantity_reserved ELSE 0 END), 0) AS total_available
    FROM hms.inventory_locations il
    JOIN hms.facilities f ON f.id = il.facility_id
    LEFT JOIN hms.locations l ON l.id = il.location_id AND l.facility_id = il.facility_id
    LEFT JOIN hms.departments d ON d.id = il.department_id AND d.facility_id = il.facility_id
    LEFT JOIN hms.stock_balances sb ON sb.inventory_location_id = il.id
    LEFT JOIN hms.inventory_items scoped_item ON scoped_item.id = sb.item_id AND scoped_item.organization_id = f.organization_id
    WHERE ${where}
    GROUP BY il.id, f.name, l.name, d.name
    ORDER BY f.name, il.name
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function listBatches(organizationId: string, input: InventorySearchPage) {
  const conditions = ['i.organization_id = $1'];
  const params: SqlValue[] = [organizationId];
  if (input.itemId) { params.push(input.itemId); conditions.push(`b.item_id = $${params.length}`); }
  if (input.q) { params.push(`%${input.q}%`); const p = `$${params.length}`; conditions.push(`(COALESCE(b.batch_number,'') ILIKE ${p} OR COALESCE(b.lot_number,'') ILIKE ${p} OR i.name ILIKE ${p} OR i.code ILIKE ${p})`); }
  if (input.expiringBefore) { params.push(input.expiringBefore); conditions.push(`b.expiry_date <= $${params.length}::date`); }
  const where = conditions.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total FROM hms.inventory_batches b
    JOIN hms.inventory_items i ON i.id = b.item_id WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT b.*, i.code AS item_code, i.name AS item_name, i.unit_of_measure,
      COALESCE(to_jsonb(s)->>'name', to_jsonb(s)->>'supplier_name', '') AS supplier_name,
      COALESCE(SUM(CASE WHEN scoped_facility.id IS NOT NULL THEN sb.quantity_on_hand ELSE 0 END), 0) AS total_on_hand,
      COALESCE(SUM(CASE WHEN scoped_facility.id IS NOT NULL THEN sb.quantity_reserved ELSE 0 END), 0) AS total_reserved,
      COALESCE(SUM(CASE WHEN scoped_facility.id IS NOT NULL THEN sb.quantity_on_hand - sb.quantity_reserved ELSE 0 END), 0) AS total_available
    FROM hms.inventory_batches b
    JOIN hms.inventory_items i ON i.id = b.item_id
    LEFT JOIN hms.suppliers s ON s.id = b.supplier_id AND s.organization_id = i.organization_id
    LEFT JOIN hms.stock_balances sb ON sb.batch_id = b.id
    LEFT JOIN hms.inventory_locations batch_location ON batch_location.id = sb.inventory_location_id
    LEFT JOIN hms.facilities scoped_facility ON scoped_facility.id = batch_location.facility_id AND scoped_facility.organization_id = i.organization_id
    WHERE ${where}
    GROUP BY b.id, i.code, i.name, i.unit_of_measure, s.id
    ORDER BY b.expiry_date NULLS LAST, b.batch_number NULLS LAST, b.lot_number NULLS LAST
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function listBalances(organizationId: string, input: InventorySearchPage) {
  const conditions = ['i.organization_id = $1', 'f.organization_id = $1'];
  const params: SqlValue[] = [organizationId];
  if (input.itemId) { params.push(input.itemId); conditions.push(`sb.item_id = $${params.length}`); }
  if (input.locationId) { params.push(input.locationId); conditions.push(`sb.inventory_location_id = $${params.length}`); }
  if (input.batchId) { params.push(input.batchId); conditions.push(`sb.batch_id = $${params.length}`); }
  if (input.q) {
    params.push(`%${input.q}%`); const p = `$${params.length}`;
    conditions.push(`(i.name ILIKE ${p} OR i.code ILIKE ${p} OR il.name ILIKE ${p} OR COALESCE(b.batch_number,'') ILIKE ${p} OR COALESCE(b.lot_number,'') ILIKE ${p})`);
  }
  const where = conditions.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total FROM hms.stock_balances sb
    JOIN hms.inventory_items i ON i.id = sb.item_id
    JOIN hms.inventory_locations il ON il.id = sb.inventory_location_id
    JOIN hms.facilities f ON f.id = il.facility_id
    LEFT JOIN hms.inventory_batches b ON b.id = sb.batch_id AND b.item_id = i.id WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT sb.*, sb.quantity_on_hand - sb.quantity_reserved AS available_quantity,
      i.code AS item_code, i.name AS item_name, i.unit_of_measure, i.reorder_level,
      il.name AS inventory_location_name, f.name AS facility_name,
      b.batch_number, b.lot_number, b.expiry_date
    FROM hms.stock_balances sb
    JOIN hms.inventory_items i ON i.id = sb.item_id
    JOIN hms.inventory_locations il ON il.id = sb.inventory_location_id
    JOIN hms.facilities f ON f.id = il.facility_id
    LEFT JOIN hms.inventory_batches b ON b.id = sb.batch_id AND b.item_id = i.id
    WHERE ${where}
    ORDER BY i.name, f.name, il.name, b.expiry_date NULLS LAST
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function listTransactions(organizationId: string, input: InventorySearchPage) {
  const conditions = [
    'i.organization_id = $1',
    `(st.from_location_id IS NULL OR EXISTS(SELECT 1 FROM hms.inventory_locations scope_from JOIN hms.facilities scope_from_facility ON scope_from_facility.id=scope_from.facility_id WHERE scope_from.id=st.from_location_id AND scope_from_facility.organization_id=$1))`,
    `(st.to_location_id IS NULL OR EXISTS(SELECT 1 FROM hms.inventory_locations scope_to JOIN hms.facilities scope_to_facility ON scope_to_facility.id=scope_to.facility_id WHERE scope_to.id=st.to_location_id AND scope_to_facility.organization_id=$1))`,
    `(st.batch_id IS NULL OR EXISTS(SELECT 1 FROM hms.inventory_batches scope_batch WHERE scope_batch.id=st.batch_id AND scope_batch.item_id=st.item_id))`,
  ];
  const params: SqlValue[] = [organizationId];
  if (input.itemId) { params.push(input.itemId); conditions.push(`st.item_id = $${params.length}`); }
  if (input.locationId) { params.push(input.locationId); const p = `$${params.length}`; conditions.push(`(st.from_location_id = ${p} OR st.to_location_id = ${p})`); }
  if (input.batchId) { params.push(input.batchId); conditions.push(`st.batch_id = $${params.length}`); }
  if (input.transactionType) { params.push(input.transactionType); conditions.push(`st.transaction_type = $${params.length}`); }
  if (input.reference) { params.push(`%${input.reference}%`); const p = `$${params.length}`; conditions.push(`(COALESCE(st.reference_type,'') ILIKE ${p} OR COALESCE(st.reason,'') ILIKE ${p} OR st.reference_id::text ILIKE ${p})`); }
  if (input.dateFrom) { params.push(input.dateFrom); conditions.push(`st.performed_at >= $${params.length}::timestamptz`); }
  if (input.dateTo) { params.push(input.dateTo); conditions.push(`st.performed_at <= $${params.length}::timestamptz`); }
  const where = conditions.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total FROM hms.stock_transactions st
    JOIN hms.inventory_items i ON i.id = st.item_id WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT st.*, i.code AS item_code, i.name AS item_name, i.unit_of_measure,
      b.batch_number, b.lot_number, b.expiry_date,
      fl.name AS from_location_name, ff.name AS from_facility_name,
      tl.name AS to_location_name, tf.name AS to_facility_name,
      u.username AS performed_by_username,
      COALESCE(NULLIF(s.display_name,''), NULLIF(CONCAT_WS(' ',s.first_name,s.last_name),'')) AS performed_by_name
    FROM hms.stock_transactions st
    JOIN hms.inventory_items i ON i.id = st.item_id
    LEFT JOIN hms.inventory_batches b ON b.id = st.batch_id AND b.item_id = i.id
    LEFT JOIN hms.inventory_locations fil ON fil.id = st.from_location_id
    LEFT JOIN hms.facilities ff ON ff.id = fil.facility_id AND ff.organization_id = i.organization_id
    LEFT JOIN hms.inventory_locations fl ON fl.id = fil.id AND ff.id IS NOT NULL
    LEFT JOIN hms.inventory_locations til ON til.id = st.to_location_id
    LEFT JOIN hms.facilities tf ON tf.id = til.facility_id AND tf.organization_id = i.organization_id
    LEFT JOIN hms.inventory_locations tl ON tl.id = til.id AND tf.id IS NOT NULL
    LEFT JOIN hms.app_users u ON u.id = st.performed_by_user_id
    LEFT JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = i.organization_id
    WHERE ${where}
    ORDER BY st.performed_at DESC, st.id DESC
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function listRequisitions(organizationId: string, input: InventorySearchPage) {
  const conditions = ['f.organization_id = $1'];
  const params: SqlValue[] = [organizationId];
  if (input.q) { params.push(`%${input.q}%`); const p = `$${params.length}`; conditions.push(`(r.id::text ILIKE ${p} OR COALESCE(r.notes,'') ILIKE ${p} OR d.name ILIKE ${p})`); }
  if (input.status) { params.push(input.status); conditions.push(`r.status = $${params.length}`); }
  if (input.priority) { params.push(input.priority); conditions.push(`r.priority = $${params.length}`); }
  if (input.departmentId) { params.push(input.departmentId); conditions.push(`r.requesting_department_id = $${params.length}`); }
  if (input.locationId) { params.push(input.locationId); conditions.push(`r.from_inventory_location_id = $${params.length}`); }
  const where = conditions.join(' AND ');
  const count = await query<{ total: string } & InventoryDbRow>(`
    SELECT COUNT(*)::text AS total FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id = r.requesting_department_id
    JOIN hms.facilities f ON f.id = d.facility_id WHERE ${where}
  `, params);
  const [limit, offset] = pagination(input);
  const rows = await query<InventoryDbRow>(`
    SELECT r.*, d.name AS requesting_department_name, f.name AS facility_name,
      CASE WHEN sourcef.id IS NOT NULL THEN il.name END AS source_location_name,
      COALESCE(NULLIF(req.display_name,''), NULLIF(CONCAT_WS(' ',req.first_name,req.last_name),'')) AS requested_by_name,
      COALESCE(NULLIF(app.display_name,''), NULLIF(CONCAT_WS(' ',app.first_name,app.last_name),'')) AS approved_by_name,
      COUNT(ri.id)::int AS item_count,
      COALESCE(SUM(ri.quantity_requested),0) AS total_quantity_requested,
      COALESCE(SUM(ri.quantity_approved),0) AS total_quantity_approved,
      COALESCE(SUM(ri.quantity_issued),0) AS total_quantity_issued
    FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id = r.requesting_department_id
    JOIN hms.facilities f ON f.id = d.facility_id
    LEFT JOIN hms.inventory_locations il ON il.id = r.from_inventory_location_id
    LEFT JOIN hms.facilities sourcef ON sourcef.id=il.facility_id AND sourcef.organization_id=f.organization_id
    LEFT JOIN hms.staff req ON req.id = r.requested_by_staff_id AND req.organization_id = f.organization_id
    LEFT JOIN hms.staff app ON app.id = r.approved_by_staff_id AND app.organization_id = f.organization_id
    LEFT JOIN hms.stock_requisition_items ri ON ri.requisition_id = r.id
    WHERE ${where}
    GROUP BY r.id, d.name, f.name, il.name, sourcef.id, req.display_name, req.first_name, req.last_name, app.display_name, app.first_name, app.last_name
    ORDER BY r.requested_at DESC, r.id DESC
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `, [...params, limit, offset]);
  return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit, offset };
}

export async function getRequisition(organizationId: string, requisitionId: string) {
  const head = await query<InventoryDbRow>(`
    SELECT r.*, d.name AS requesting_department_name, f.id AS organization_facility_id,
      f.name AS facility_name, CASE WHEN sourcef.id IS NOT NULL THEN il.name END AS source_location_name,
      COALESCE(NULLIF(req.display_name,''), NULLIF(CONCAT_WS(' ',req.first_name,req.last_name),'')) AS requested_by_name,
      COALESCE(NULLIF(app.display_name,''), NULLIF(CONCAT_WS(' ',app.first_name,app.last_name),'')) AS approved_by_name
    FROM hms.stock_requisitions r
    JOIN hms.departments d ON d.id = r.requesting_department_id
    JOIN hms.facilities f ON f.id = d.facility_id
    LEFT JOIN hms.inventory_locations il ON il.id = r.from_inventory_location_id
    LEFT JOIN hms.facilities sourcef ON sourcef.id=il.facility_id AND sourcef.organization_id=f.organization_id
    LEFT JOIN hms.staff req ON req.id = r.requested_by_staff_id AND req.organization_id = f.organization_id
    LEFT JOIN hms.staff app ON app.id = r.approved_by_staff_id AND app.organization_id = f.organization_id
    WHERE r.id = $1 AND f.organization_id = $2
    LIMIT 1
  `, [requisitionId, organizationId]);
  if (!head.rows[0]) return null;
  const items = await query<InventoryDbRow>(`
    SELECT ri.*, i.code AS item_code, i.name AS item_name, i.unit_of_measure,
      i.track_batch, i.track_expiry,
      COALESCE(SUM(sb.quantity_on_hand - sb.quantity_reserved),0) AS source_available
    FROM hms.stock_requisition_items ri
    JOIN hms.inventory_items i ON i.id = ri.item_id AND i.organization_id = $2
    LEFT JOIN hms.stock_balances sb ON sb.item_id = i.id AND sb.inventory_location_id = $3
    WHERE ri.requisition_id = $1
    GROUP BY ri.id, i.id
    ORDER BY i.name, i.code
  `, [requisitionId, organizationId, head.rows[0].from_inventory_location_id]);
  return { ...head.rows[0], items: items.rows };
}

export async function getInventoryLookups(organizationId: string) {
  const [facilities, departments, locations, medications, suppliers, inventoryLocations] = await Promise.all([
    query<InventoryDbRow>('SELECT id, name, code FROM hms.facilities WHERE organization_id=$1 AND active=true ORDER BY name', [organizationId]),
    query<InventoryDbRow>(`SELECT d.id, d.name, d.code, d.facility_id, f.name AS facility_name FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE f.organization_id=$1 AND d.active=true ORDER BY f.name,d.name`, [organizationId]),
    query<InventoryDbRow>(`SELECT l.id,l.name,l.code,l.facility_id,l.department_id,f.name AS facility_name FROM hms.locations l JOIN hms.facilities f ON f.id=l.facility_id WHERE f.organization_id=$1 AND l.active=true ORDER BY f.name,l.name`, [organizationId]),
    query<InventoryDbRow>(`SELECT id,code,generic_name,brand_name,strength,dosage_form FROM hms.medications WHERE organization_id=$1 AND active=true ORDER BY generic_name,code`, [organizationId]),
    query<InventoryDbRow>(`SELECT id,COALESCE(to_jsonb(s)->>'name',to_jsonb(s)->>'supplier_name','') AS name,status FROM hms.suppliers s WHERE organization_id=$1 ORDER BY name`, [organizationId]),
    query<InventoryDbRow>(`SELECT il.id,il.name,il.facility_id,il.department_id,il.inventory_location_type,f.name AS facility_name,d.name AS department_name FROM hms.inventory_locations il JOIN hms.facilities f ON f.id=il.facility_id LEFT JOIN hms.departments d ON d.id=il.department_id AND d.facility_id=il.facility_id WHERE f.organization_id=$1 AND il.active=true ORDER BY f.name,il.name`, [organizationId]),
  ]);
  return { facilities: facilities.rows, departments: departments.rows, locations: locations.rows, medications: medications.rows, suppliers: suppliers.rows, inventoryLocations: inventoryLocations.rows };
}

export async function clientGetOrganizationItem(client: PoolClient, organizationId: string, itemId: string, lock = false) {
  const result = await client.query<InventoryDbRow>(`
    SELECT i.* FROM hms.inventory_items i WHERE i.id=$1 AND i.organization_id=$2${lock ? ' FOR UPDATE' : ''}
  `, [itemId, organizationId]);
  return result.rows[0] ?? null;
}

export async function clientGetOrganizationLocation(client: PoolClient, organizationId: string, locationId: string, requireActive = true, lock = false) {
  const result = await client.query<InventoryDbRow>(`
    SELECT il.*, f.organization_id FROM hms.inventory_locations il
    JOIN hms.facilities f ON f.id=il.facility_id
    WHERE il.id=$1 AND f.organization_id=$2 AND ($3::boolean=false OR il.active=true)${lock ? ' FOR UPDATE OF il' : ''}
  `, [locationId, organizationId, requireActive]);
  return result.rows[0] ?? null;
}

export async function clientGetBatch(client: PoolClient, organizationId: string, itemId: string, batchId: string, lock = false) {
  const result = await client.query<InventoryDbRow>(`
    SELECT b.* FROM hms.inventory_batches b
    JOIN hms.inventory_items i ON i.id=b.item_id
    WHERE b.id=$1 AND b.item_id=$2 AND i.organization_id=$3${lock ? ' FOR UPDATE OF b' : ''}
  `, [batchId, itemId, organizationId]);
  return result.rows[0] ?? null;
}

export async function clientValidateDepartmentFacility(client: PoolClient, organizationId: string, departmentId: string, facilityId: string) {
  const result = await client.query(`
    SELECT 1 FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id
    WHERE d.id=$1 AND d.facility_id=$2 AND f.organization_id=$3
  `, [departmentId, facilityId, organizationId]);
  return result.rowCount === 1;
}

export async function clientValidateLocationFacility(client: PoolClient, organizationId: string, locationId: string, facilityId: string) {
  const result = await client.query(`
    SELECT 1 FROM hms.locations l JOIN hms.facilities f ON f.id=l.facility_id
    WHERE l.id=$1 AND l.facility_id=$2 AND f.organization_id=$3
  `, [locationId, facilityId, organizationId]);
  return result.rowCount === 1;
}

export async function clientValidateSupplier(client: PoolClient, organizationId: string, supplierId: string, requireActive = true) {
  const result = await client.query(
    "SELECT 1 FROM hms.suppliers WHERE id=$1 AND organization_id=$2 AND ($3::boolean=false OR status='active')",
    [supplierId, organizationId, requireActive],
  );
  return result.rowCount === 1;
}

export async function clientValidateMedication(client: PoolClient, organizationId: string, medicationId: string) {
  const result = await client.query('SELECT id FROM hms.medications WHERE id=$1 AND organization_id=$2', [medicationId, organizationId]);
  return result.rows[0] ?? null;
}

export async function clientValidateDepartment(client: PoolClient, organizationId: string, departmentId: string) {
  const result = await client.query(`
    SELECT d.id,d.facility_id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id
    WHERE d.id=$1 AND f.organization_id=$2
  `, [departmentId, organizationId]);
  return result.rows[0] ?? null;
}

export async function clientResolveDepartmentInventoryLocation(client: PoolClient, organizationId: string, departmentId: string) {
  const result = await client.query<InventoryDbRow>(`
    SELECT il.id FROM hms.inventory_locations il
    JOIN hms.facilities f ON f.id=il.facility_id
    JOIN hms.departments d ON d.id=il.department_id AND d.facility_id=il.facility_id
    WHERE il.department_id=$1 AND il.active=true AND d.id=$1 AND f.organization_id=$2
    ORDER BY il.id FOR UPDATE OF il
  `, [departmentId, organizationId]);
  return result.rows;
}

export async function clientResolveActor(client: PoolClient, organizationId: string, authUserId: string) {
  const result = await client.query<{ app_user_id: string; staff_id: string } & InventoryDbRow>(`
    SELECT u.id AS app_user_id, s.id AS staff_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1 AND u.status='active' AND s.organization_id=$2
    LIMIT 1
  `, [authUserId, organizationId]);
  return result.rows[0] ?? null;
}

export async function clientEnsureBalance(client: PoolClient, itemId: string, locationId: string, batchId: string | null) {
  await client.query(`
    INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
    VALUES($1,$2,$3,0,0)
    ON CONFLICT (item_id,inventory_location_id,batch_id) DO NOTHING
  `, [itemId, locationId, batchId]);
}

export async function clientLockBalance(client: PoolClient, itemId: string, locationId: string, batchId: string | null) {
  await clientEnsureBalance(client, itemId, locationId, batchId);
  const result = await client.query<InventoryDbRow>(`
    SELECT * FROM hms.stock_balances
    WHERE item_id=$1 AND inventory_location_id=$2 AND batch_id IS NOT DISTINCT FROM $3::uuid
    FOR UPDATE
  `, [itemId, locationId, batchId]);
  return result.rows[0];
}

export async function clientInsertStockTransaction(client: PoolClient, input: {
  itemId: string;
  batchId: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  type: string;
  quantity: number | string;
  unitCost?: number | string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  reason?: string | null;
  actorUserId: string;
  metadata?: Record<string, unknown>;
}) {
  const result = await client.query<InventoryDbRow>(`
    INSERT INTO hms.stock_transactions(
      item_id,batch_id,from_location_id,to_location_id,transaction_type,quantity,unit_cost,
      reference_type,reference_id,reason,performed_by_user_id,metadata
    ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
    RETURNING *
  `, [input.itemId,input.batchId,input.fromLocationId,input.toLocationId,input.type,input.quantity,
    input.unitCost ?? null,input.referenceType ?? null,input.referenceId ?? null,input.reason ?? null,
    input.actorUserId,JSON.stringify(input.metadata ?? {})]);
  return result.rows[0];
}

export async function clientAdjustBalance(client: PoolClient, balanceId: string, delta: number | string) {
  const result = await client.query<InventoryDbRow>(`
    UPDATE hms.stock_balances
    SET quantity_on_hand=quantity_on_hand+$2, updated_at=now()
    WHERE id=$1
    RETURNING *
  `, [balanceId, delta]);
  return result.rows[0];
}

export async function clientFindFefoBatches(client: PoolClient, itemId: string, locationId: string) {
  const result = await client.query<InventoryDbRow>(`
    SELECT b.id,b.expiry_date,sb.quantity_on_hand,sb.quantity_reserved,
      sb.quantity_on_hand-sb.quantity_reserved AS available_quantity
    FROM hms.stock_balances sb
    JOIN hms.inventory_batches b ON b.id=sb.batch_id AND b.item_id=sb.item_id
    WHERE sb.item_id=$1 AND sb.inventory_location_id=$2
      AND b.expiry_date IS NOT NULL AND b.expiry_date >= CURRENT_DATE
      AND sb.quantity_on_hand > sb.quantity_reserved
    ORDER BY b.expiry_date,b.id
  `, [itemId, locationId]);
  return result.rows;
}

export async function clientValidateBatchNotExpired(client: PoolClient, batchId: string) {
  const result = await client.query(`SELECT 1 FROM hms.inventory_batches WHERE id=$1 AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE)`, [batchId]);
  return result.rowCount === 1;
}
