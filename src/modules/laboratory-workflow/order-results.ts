// "Enter results for this order" (owner hand test 2026-11-30, note 23): one screen lists every test of
// the order; all values are saved together and released as preliminary ("Not verified yet"), then the
// verifier verifies them together. Same rules as entering one result at a time.
import type { PoolClient } from 'pg';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { transaction } from '@/lib/database';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { alertCriticalResult, releaseResultInTransaction, transitionOrderInTransaction } from './workflow.service';

type Scope = { organizationId: string; authUserId: string; id: string };

const uuid = z.string().uuid();
const enterSchema = z.object({
  items: z.array(z.object({
    labOrderItemId: uuid,
    value: z.string().trim().min(1, 'Type the result.').max(2000),
    unit: z.string().trim().max(100).nullable().optional(),
    comment: z.string().trim().max(2000).nullable().optional(),
    critical: z.boolean().optional(),
  })).min(1, 'Type at least one result.').max(100),
});

/** "12-16", "12 – 16" or "3.5 to 5.1" → numbers; anything else stays text. */
export function parseRange(text: string | null | undefined): { low: number; high: number } | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*$/i.exec(text ?? '');
  if (!match) return null;
  const low = Number(match[1]); const high = Number(match[2]);
  return low <= high ? { low, high } : null;
}

export function valueOf(text: string): { number: number | null; text: string | null } {
  return /^-?\d+(?:\.\d+)?$/.test(text) && Number.isFinite(Number(text)) ? { number: Number(text), text: null } : { number: null, text };
}

/** low / high / normal against the test's reference range; null when it cannot be compared. */
export function flagFor(value: number | null, range: { low: number; high: number } | null): 'low' | 'high' | 'normal' | null {
  if (value === null || !range) return null;
  return value < range.low ? 'low' : value > range.high ? 'high' : 'normal';
}

async function lockOrder(client: PoolClient, scope: Scope) {
  const found = await client.query<{ id: string; patient_id: string; encounter_id: string | null; status: string; specimen_required: boolean }>(`
    SELECT lo.id, lo.patient_id, lo.encounter_id, lo.status, lo.specimen_required FROM hms.lab_orders lo JOIN hms.patients p ON p.id = lo.patient_id
    WHERE lo.id = $1 AND p.organization_id = $2 FOR UPDATE OF lo`, [scope.id, scope.organizationId]);
  if (!found.rows[0]) throw new NotFoundError('Laboratory order not found.');
  return found.rows[0];
}

export async function enterOrderResults(scope: Scope, input: unknown) {
  const parsed = enterSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Check the results.', parsed.error.flatten());
  const wanted = new Map(parsed.data.items.map((item) => [item.labOrderItemId, item]));
  if (wanted.size !== parsed.data.items.length) throw new ValidationError('A test is listed twice.');
  return transaction(async (client) => {
    const order = await lockOrder(client, scope);
    if (!['submitted', 'in_progress'].includes(order.status)) throw new ConflictError(order.status === 'draft' ? 'Send the order to the laboratory first.' : `Results cannot be entered: the order is ${order.status.replace('_', ' ')}.`);
    const staff = await client.query<{ id: string }>(`SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id WHERE u.auth_user_id = $1 AND s.organization_id = $2 LIMIT 1`, [scope.authUserId, scope.organizationId]);
    if (!staff.rows[0]) throw new NotFoundError('Your login is not linked to a staff record.');
    const items = await client.query<{ id: string; status: string; name: string; code: string | null; unit: string | null; range: string | null; specimen_type: string | null; active_result: string | null }>(`
      SELECT oi.id, oi.status, oi.test_name_snapshot AS name, oi.test_code_snapshot AS code, oi.unit_snapshot AS unit, oi.reference_range_snapshot AS range, oi.specimen_type_snapshot AS specimen_type,
        (SELECT lr.id FROM hms.lab_results lr WHERE lr.lab_order_item_id = oi.id AND lr.result_status <> 'cancelled' LIMIT 1) AS active_result
      FROM hms.lab_order_items oi WHERE oi.lab_order_id = $1 ORDER BY oi.created_at, oi.id FOR UPDATE OF oi`, [scope.id]);
    const specimens = await client.query<{ id: string; specimen_type: string | null }>(`SELECT id, specimen_type FROM hms.specimens WHERE lab_order_id = $1 AND patient_id = $2 AND status NOT IN ('rejected', 'pending') ORDER BY created_at DESC`, [scope.id, order.patient_id]);
    if (order.specimen_required && !specimens.rows.length) throw new ConflictError('Collect the specimen first, then enter the results.');
    for (const id of wanted.keys()) if (!items.rows.some((item) => item.id === id)) throw new ValidationError('A test does not belong to this order. Reload the page.');
    if (order.status === 'submitted') await transitionOrderInTransaction(client, scope, 'in_progress');

    const saved: { id: string; testName: string; critical: boolean; alerted: string[] }[] = [];
    for (const item of items.rows) {
      const entry = wanted.get(item.id);
      if (!entry) continue;
      if (item.status === 'cancelled') throw new ConflictError(`${item.name} is cancelled.`);
      if (item.active_result) throw new ConflictError(`${item.name} already has a result. Open it from the Results tab.`);
      const sameType = specimens.rows.find((s) => (s.specimen_type ?? '').toLowerCase() === (item.specimen_type ?? '').toLowerCase());
      const specimen = sameType ?? (specimens.rows.length === 1 ? specimens.rows[0] : null);
      const value = valueOf(entry.value); const range = parseRange(item.range);
      const result = await client.query<{ id: string }>(`
        INSERT INTO hms.lab_results (lab_order_id, lab_order_item_id, specimen_id, patient_id, encounter_id, result_status, conclusion, performed_by_staff_id, critical_result, metadata)
        VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, false, '{}'::jsonb) RETURNING id`,
      [scope.id, item.id, specimen?.id ?? null, order.patient_id, order.encounter_id, entry.comment || null, staff.rows[0].id]);
      const id = result.rows[0].id;
      await client.query(`
        INSERT INTO hms.lab_result_items (lab_result_id, analyte_code, analyte_name, value_numeric, value_text, unit, reference_low, reference_high, reference_text, interpretation, abnormal_flag, sort_order)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, 0)`,
      [id, item.code, item.name, value.number, value.text, entry.unit || item.unit, range?.low ?? null, range?.high ?? null, range ? null : item.range, flagFor(value.number, range)]);
      await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId, patientId: order.patient_id, encounterId: order.encounter_id ?? undefined,
        action: 'lab_result.created', entityType: 'lab_result', entityId: id, newValues: { labOrderId: scope.id, labOrderItemId: item.id, specimenId: specimen?.id ?? null, resultStatus: 'draft' } });
      let alerted: string[] = [];
      if (entry.critical) {
        await client.query('UPDATE hms.lab_results SET critical_result = true, updated_at = now() WHERE id = $1', [id]);
        await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId, patientId: order.patient_id, encounterId: order.encounter_id ?? undefined,
          action: 'lab_result.critical_designated', entityType: 'lab_result', entityId: id, oldValues: { criticalResult: false }, newValues: { criticalResult: true } });
        alerted = await alertCriticalResult(client, scope.organizationId, scope.authUserId, id);
      }
      await releaseResultInTransaction(client, { ...scope, id }, 'preliminary');
      saved.push({ id, testName: item.name, critical: Boolean(entry.critical), alerted });
    }
    return { saved };
  });
}

/** Verifies every released result of the order. A critical result whose call is not recorded is left and named. */
export async function verifyOrderResults(scope: Scope) {
  return transaction(async (client) => {
    await lockOrder(client, scope);
    const rows = await client.query<{ id: string; name: string | null; critical: boolean; notified: boolean }>(`
      SELECT lr.id, oi.test_name_snapshot AS name, lr.critical_result AS critical, lr.critical_notified_at IS NOT NULL AS notified
      FROM hms.lab_results lr LEFT JOIN hms.lab_order_items oi ON oi.id = lr.lab_order_item_id
      WHERE lr.lab_order_id = $1 AND lr.result_status = 'preliminary' ORDER BY lr.created_at FOR UPDATE OF lr`, [scope.id]);
    if (!rows.rows.length) throw new ConflictError('There is no released result waiting to be verified on this order.');
    const ready = rows.rows.filter((r) => !r.critical || r.notified);
    for (const row of ready) await releaseResultInTransaction(client, { ...scope, id: row.id }, 'final');
    return { verified: ready.length, waitingForCall: rows.rows.filter((r) => r.critical && !r.notified).map((r) => r.name ?? 'Result') };
  });
}

export async function orderResultsHandler(req: NextRequest, labOrderId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.LAB_RESULTS.CREATE);
    await requirePermission(req, PERMISSIONS.LAB_RESULT_ITEMS.CREATE);
    await requirePermission(req, PERMISSIONS.LAB_RESULTS.UPDATE);
    if (!uuid.safeParse(labOrderId).success) throw new ValidationError('The laboratory order is not valid.');
    return successResponse(await enterOrderResults({ organizationId: auth.organizationId, authUserId: auth.userId, id: labOrderId }, await req.json().catch(() => ({}))), 201);
  } catch (error) { return errorResponse(error); }
}

export async function verifyOrderResultsHandler(req: NextRequest, labOrderId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.LAB_RESULTS.VERIFY);
    if (!uuid.safeParse(labOrderId).success) throw new ValidationError('The laboratory order is not valid.');
    return successResponse(await verifyOrderResults({ organizationId: auth.organizationId, authUserId: auth.userId, id: labOrderId }));
  } catch (error) { return errorResponse(error); }
}
