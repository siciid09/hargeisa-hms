// Stock reconciliation (read-only).
//   GET /api/v1/inventory/reconciliation    stock_balances.read + stock_transactions.read
// 1. Ledger check: for every (item, location, batch) the on-hand balance must equal the net of
//    the stock ledger: RECEIVE / ADJUSTMENT_IN / TRANSFER-in add; ADJUSTMENT_OUT / DISPENSE /
//    REQUISITION_ISSUE / TRANSFER-out subtract. Balances with no history and history with no
//    balance row are reported too.
// 2. Expired stock still on hand, and stock expiring within the window.
// 3. Items below their minimum or reorder level (summed across batches per location).
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';

export const IN_TYPES = ['RECEIVE', 'ADJUSTMENT_IN'] as const;
export const OUT_TYPES = ['ADJUSTMENT_OUT', 'DISPENSE', 'REQUISITION_ISSUE'] as const;

/** Net ledger movement per (item, location, batch). TRANSFER counts out of `from` and into `to`. */
export const LEDGER_NET_SQL = `
  SELECT item_id, location_id, batch_id, SUM(delta) AS ledger_quantity, COUNT(*) AS movements, MAX(performed_at) AS last_movement_at
  FROM (
    SELECT st.item_id, st.to_location_id AS location_id, st.batch_id, st.quantity AS delta, st.performed_at
      FROM hms.stock_transactions st WHERE st.transaction_type IN ('RECEIVE','ADJUSTMENT_IN','TRANSFER') AND st.to_location_id IS NOT NULL
    UNION ALL
    SELECT st.item_id, st.from_location_id, st.batch_id, -st.quantity, st.performed_at
      FROM hms.stock_transactions st WHERE st.transaction_type IN ('ADJUSTMENT_OUT','DISPENSE','REQUISITION_ISSUE','TRANSFER') AND st.from_location_id IS NOT NULL
  ) movements
  GROUP BY item_id, location_id, batch_id`;

export const reconciliationSchema = z.object({
  expiringWithinDays: z.coerce.number().int().min(1).max(365).default(90),
  facilityId: z.uuid().optional(),
}).strict();

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null ? 0 : Number(v));
const d = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Pure comparison used for the ledger check (exported for unit tests). Tolerance handles numeric(…, 3) rounding. */
export function classifyLedgerRow(balance: number | null, ledger: number | null): 'balanced' | 'mismatch' | 'balance_without_history' | 'history_without_balance' {
  const b = balance ?? 0; const l = ledger ?? 0;
  if (balance == null) return Math.abs(l) < 0.0005 ? 'balanced' : 'history_without_balance';
  if (ledger == null) return Math.abs(b) < 0.0005 ? 'balanced' : 'balance_without_history';
  return Math.abs(b - l) < 0.0005 ? 'balanced' : 'mismatch';
}

export async function getReconciliation(organizationId: string, raw: unknown) {
  const parsed = reconciliationSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Invalid reconciliation filters.', parsed.error.issues);
  const { expiringWithinDays, facilityId } = parsed.data;
  const scope = [organizationId, facilityId ?? null];

  const [ledger, expiry, levels] = await Promise.all([
    query<Row>(`
      WITH ledger AS (${LEDGER_NET_SQL}),
      balances AS (SELECT sb.item_id, sb.inventory_location_id AS location_id, sb.batch_id, sb.quantity_on_hand, sb.quantity_reserved FROM hms.stock_balances sb)
      SELECT COALESCE(b.item_id, l.item_id) AS item_id, COALESCE(b.location_id, l.location_id) AS location_id, COALESCE(b.batch_id, l.batch_id) AS batch_id,
        b.quantity_on_hand, b.quantity_reserved, l.ledger_quantity, l.movements, l.last_movement_at,
        i.code AS item_code, i.name AS item_name, i.unit_of_measure, il.name AS location_name, bt.batch_number
      FROM balances b
      FULL OUTER JOIN ledger l ON l.item_id = b.item_id AND l.location_id = b.location_id AND l.batch_id IS NOT DISTINCT FROM b.batch_id
      JOIN hms.inventory_items i ON i.id = COALESCE(b.item_id, l.item_id) AND i.organization_id = $1
      JOIN hms.inventory_locations il ON il.id = COALESCE(b.location_id, l.location_id)
      JOIN hms.facilities f ON f.id = il.facility_id AND f.organization_id = $1
      LEFT JOIN hms.inventory_batches bt ON bt.id = COALESCE(b.batch_id, l.batch_id)
      WHERE ($2::uuid IS NULL OR il.facility_id = $2)
      ORDER BY i.name, il.name, bt.batch_number NULLS FIRST`, scope),
    query<Row>(`
      SELECT i.code AS item_code, i.name AS item_name, i.unit_of_measure, il.name AS location_name, bt.batch_number, bt.expiry_date,
        sb.quantity_on_hand, (bt.expiry_date - CURRENT_DATE) AS days_to_expiry
      FROM hms.stock_balances sb
      JOIN hms.inventory_batches bt ON bt.id = sb.batch_id
      JOIN hms.inventory_items i ON i.id = sb.item_id AND i.organization_id = $1
      JOIN hms.inventory_locations il ON il.id = sb.inventory_location_id
      JOIN hms.facilities f ON f.id = il.facility_id AND f.organization_id = $1
      WHERE ($2::uuid IS NULL OR il.facility_id = $2) AND sb.quantity_on_hand > 0 AND bt.expiry_date IS NOT NULL
        AND bt.expiry_date < CURRENT_DATE + $3::int
      ORDER BY bt.expiry_date, i.name`, [...scope, expiringWithinDays]),
    query<Row>(`
      SELECT i.code AS item_code, i.name AS item_name, i.unit_of_measure, il.name AS location_name, i.minimum_level, i.reorder_level,
        COALESCE(SUM(sb.quantity_on_hand - sb.quantity_reserved), 0) AS available
      FROM hms.inventory_items i
      JOIN hms.stock_balances sb ON sb.item_id = i.id
      JOIN hms.inventory_locations il ON il.id = sb.inventory_location_id
      JOIN hms.facilities f ON f.id = il.facility_id AND f.organization_id = $1
      WHERE i.organization_id = $1 AND i.active AND ($2::uuid IS NULL OR il.facility_id = $2) AND (i.reorder_level IS NOT NULL OR i.minimum_level IS NOT NULL)
      GROUP BY i.id, il.id
      HAVING COALESCE(SUM(sb.quantity_on_hand - sb.quantity_reserved), 0) <= GREATEST(COALESCE(i.reorder_level, 0), COALESCE(i.minimum_level, 0))
      ORDER BY (COALESCE(SUM(sb.quantity_on_hand - sb.quantity_reserved), 0) <= COALESCE(i.minimum_level, -1)) DESC, i.name`, scope),
  ]);

  const rows = ledger.rows.map((r) => {
    const balance = r.quantity_on_hand == null ? null : n(r.quantity_on_hand);
    const ledgerQty = r.ledger_quantity == null ? null : n(r.ledger_quantity);
    return {
      itemCode: r.item_code, itemName: r.item_name, unit: r.unit_of_measure, locationName: r.location_name, batchNumber: r.batch_number ?? null,
      onHand: balance, reserved: r.quantity_reserved == null ? null : n(r.quantity_reserved), ledgerQuantity: ledgerQty,
      difference: balance == null || ledgerQty == null ? (balance ?? 0) - (ledgerQty ?? 0) : balance - ledgerQty,
      movements: n(r.movements), lastMovementAt: r.last_movement_at instanceof Date ? r.last_movement_at.toISOString() : r.last_movement_at ?? null,
      status: classifyLedgerRow(balance, ledgerQty),
    };
  });
  const discrepancies = rows.filter((r) => r.status !== 'balanced');
  const expiredOnHand = expiry.rows.filter((r) => n(r.days_to_expiry) < 0);
  const expiringSoon = expiry.rows.filter((r) => n(r.days_to_expiry) >= 0);
  const mapExpiry = (r: Row) => ({ itemCode: r.item_code, itemName: r.item_name, unit: r.unit_of_measure, locationName: r.location_name, batchNumber: r.batch_number,
    expiryDate: d(r.expiry_date), daysToExpiry: n(r.days_to_expiry), onHand: n(r.quantity_on_hand) });
  return {
    generatedAt: new Date().toISOString(),
    balanced: discrepancies.length === 0,
    summary: { positionsChecked: rows.length, discrepancies: discrepancies.length, expiredOnHand: expiredOnHand.length, expiringSoon: expiringSoon.length,
      belowMinimum: levels.rows.filter((r) => r.minimum_level != null && n(r.available) <= n(r.minimum_level)).length, atOrBelowReorder: levels.rows.length, expiringWithinDays },
    discrepancies,
    expiredOnHand: expiredOnHand.map(mapExpiry),
    expiringSoon: expiringSoon.map(mapExpiry),
    lowStock: levels.rows.map((r) => ({ itemCode: r.item_code, itemName: r.item_name, unit: r.unit_of_measure, locationName: r.location_name,
      available: n(r.available), minimumLevel: r.minimum_level == null ? null : n(r.minimum_level), reorderLevel: r.reorder_level == null ? null : n(r.reorder_level),
      belowMinimum: r.minimum_level != null && n(r.available) <= n(r.minimum_level) })),
  };
}

export async function reconciliationHandler(req: NextRequest) {
  try {
    await requirePermission(req, PERMISSIONS.STOCK_BALANCES.READ);
    const auth = await requirePermission(req, PERMISSIONS.STOCK_TRANSACTIONS.READ);
    return successResponse(await getReconciliation(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries())));
  } catch (error) { return errorResponse(error); }
}
