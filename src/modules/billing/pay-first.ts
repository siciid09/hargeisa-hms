// Pay first (owner decisions 1-2, 2026-11-22).
// - All outpatient services are pay-first: consultation (OPD), laboratory, radiology, pharmacy.
//   Emergency is never pay-first, and neither is an admitted patient (open account, billed at
//   discharge).
// - Serving an unpaid patient is allowed for the doctor in charge, the department head or the
//   admin, always with a reason, recorded in hms.billing_clearances and the audit log. An emergency
//   patient in a pay-first queue is allowed automatically (recorded with basis 'emergency').
import type { PoolClient } from 'pg';

import { query, transaction } from '@/lib/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { ensureAutoCharges } from './auto-charges';

export type PayState = 'paid' | 'not_paid' | 'needs_price' | 'cleared' | 'exempt' | 'no_charge';
export type PayStatus = { state: PayState; owed: string; label: string; clearedBy?: string | null; reason?: string | null; /** Services the patient cannot pay yet because they have no price. */ missingPrices?: string };
export const PAY_FIRST_POINTS = new Set(['opd', 'laboratory', 'radiology', 'pharmacy']);
const POINT_SOURCES: Record<string, string[]> = { opd: ['queue_entry', 'appointment'], laboratory: ['lab_order_item'], radiology: ['imaging_order'], pharmacy: ['medication_request'] };

type Entry = { id: string; patient_id: string; encounter_id: string | null; appointment_id: string | null; metadata: Record<string, unknown> | null; joined_at: Date | string };

// Automatic charges are refreshed at most once a minute per patient (queue boards refresh often).
const lastEnsured = new Map<string, number>();
async function refreshCharges(organizationId: string, patientIds: string[]) {
  const now = Date.now();
  for (const id of new Set(patientIds)) {
    if ((lastEnsured.get(id) ?? 0) > now - 60_000) continue;
    lastEnsured.set(id, now);
    await ensureAutoCharges(organizationId, id).catch((error) => console.error('[pay-first] automatic charges failed', error));
  }
}

/** Paid / Not paid for queue entries at one service point. */
export async function queuePayStatuses(organizationId: string, servicePoint: string | null, entries: Entry[]): Promise<Record<string, PayStatus>> {
  const out: Record<string, PayStatus> = {};
  if (!entries.length) return out;
  if (!servicePoint || !PAY_FIRST_POINTS.has(servicePoint)) {
    for (const e of entries) out[e.id] = { state: 'exempt', owed: '0.00', label: servicePoint === 'emergency' ? 'Emergency: pay later' : 'Pay later' };
    return out;
  }
  await refreshCharges(organizationId, entries.map((e) => e.patient_id));
  const sources = POINT_SOURCES[servicePoint];
  const rows = await query<{ entry_id: string; admitted: boolean; emergency: boolean; cleared_by: string | null; clear_reason: string | null; owed: string; unpaid: number; needs_price: number; charges: number; unpriced: string | null }>(`
    WITH e AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, patient_id uuid, encounter_id uuid, appointment_id uuid, origin_id uuid, joined_at timestamptz))
    SELECT e.id AS entry_id,
      EXISTS (SELECT 1 FROM hms.admissions ad WHERE ad.patient_id = e.patient_id AND ad.status = 'admitted') AS admitted,
      EXISTS (SELECT 1 FROM hms.encounters en WHERE en.id = e.encounter_id AND en.encounter_type IN ('emergency', 'er')) AS emergency,
      (SELECT coalesce(nullif(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)) FROM hms.billing_clearances bc LEFT JOIN hms.staff s ON s.id = bc.approved_by_staff_id
        WHERE bc.organization_id = $1 AND bc.kind = 'serve_unpaid' AND bc.entity_type = 'queue_entry' AND bc.entity_id = e.id ORDER BY bc.created_at DESC LIMIT 1) AS cleared_by,
      (SELECT bc.reason FROM hms.billing_clearances bc WHERE bc.organization_id = $1 AND bc.kind = 'serve_unpaid' AND bc.entity_type = 'queue_entry' AND bc.entity_id = e.id ORDER BY bc.created_at DESC LIMIT 1) AS clear_reason,
      coalesce(sum(CASE WHEN c.unpaid THEN c.owed ELSE 0 END), 0)::text AS owed,
      count(*) FILTER (WHERE c.unpaid)::int AS unpaid, count(*) FILTER (WHERE c.needs_price)::int AS needs_price, count(c.id)::int AS charges,
      string_agg(DISTINCT c.service, ', ') FILTER (WHERE c.needs_price) AS unpriced
    FROM e
    LEFT JOIN LATERAL (
      SELECT ec.id, ec.needs_price, (SELECT cc.name FROM hms.charge_catalog cc WHERE cc.id = ec.charge_id) AS service,
        (ec.status IN ('unbilled', 'reserved') OR (ec.status = 'invoiced' AND i.status <> 'paid')) AS unpaid,
        CASE WHEN ec.status IN ('unbilled', 'reserved') THEN ec.total_amount ELSE coalesce(i.balance_amount, 0) END AS owed
      FROM hms.encounter_charges ec LEFT JOIN hms.invoices i ON i.id = ec.reserved_invoice_id
      WHERE ec.organization_id = $1 AND ec.patient_id = e.patient_id AND ec.status <> 'reversed' AND ec.source_type = ANY($3::text[])
        AND (
          ($4 = 'opd' AND ((ec.source_type = 'queue_entry' AND ec.source_id IN (e.id, e.origin_id)) OR (ec.source_type = 'appointment' AND ec.source_id = e.appointment_id)))
          OR ($4 <> 'opd' AND (ec.encounter_id = e.encounter_id OR (e.encounter_id IS NULL AND ec.created_at >= e.joined_at - interval '12 hours')))
        )
    ) c ON true
    GROUP BY e.id, e.patient_id, e.encounter_id`, [organizationId, JSON.stringify(entries.map((e) => ({ id: e.id, patient_id: e.patient_id, encounter_id: e.encounter_id, appointment_id: e.appointment_id,
      origin_id: typeof e.metadata?.fromEntryId === 'string' ? e.metadata.fromEntryId : null, joined_at: e.joined_at }))), sources, servicePoint]);
  for (const r of rows.rows) {
    if (r.admitted) out[r.entry_id] = { state: 'exempt', owed: '0.00', label: 'Inpatient: billed at discharge' };
    else if (r.emergency) out[r.entry_id] = { state: 'exempt', owed: r.owed, label: 'Emergency: pay later' };
    else if (r.unpaid === 0) out[r.entry_id] = { state: r.charges ? 'paid' : 'no_charge', owed: '0.00', label: r.charges ? 'Paid' : 'Nothing to pay' };
    else if (r.cleared_by !== null || r.clear_reason) out[r.entry_id] = { state: 'cleared', owed: r.owed, label: 'Allowed unpaid', clearedBy: r.cleared_by, reason: r.clear_reason };
    else if (r.needs_price) out[r.entry_id] = { state: 'needs_price', owed: r.owed, label: `Not paid · no price yet: ${r.unpriced ?? 'service'}${Number(r.owed) > 0 ? ` · USD ${Number(r.owed).toFixed(2)} to pay` : ''}`, missingPrices: r.unpriced ?? 'The service' };
    else out[r.entry_id] = { state: 'not_paid', owed: r.owed, label: `Not paid · USD ${Number(r.owed).toFixed(2)}` };
  }
  return out;
}

/** Throws when service may not start: pay-first point, unpaid, not allowed. Records an automatic emergency clearance. */
export async function assertMayServe(client: PoolClient, auth: { organizationId: string }, entry: Entry & { queue_id: string }, servicePoint: string | null) {
  if (!servicePoint || !PAY_FIRST_POINTS.has(servicePoint)) return;
  const status = (await queuePayStatuses(auth.organizationId, servicePoint, [entry]))[entry.id];
  if (!status || ['paid', 'no_charge', 'cleared'].includes(status.state)) return;
  if (status.state === 'exempt') {
    if (status.label.startsWith('Emergency')) {
      await client.query(`INSERT INTO hms.billing_clearances (organization_id, patient_id, kind, entity_type, entity_id, reason, basis, outstanding_amount, currency)
        SELECT $1, $2, 'serve_unpaid', 'queue_entry', $3, 'Emergency patient: allowed automatically', 'emergency', $4, 'USD'
        WHERE NOT EXISTS (SELECT 1 FROM hms.billing_clearances WHERE organization_id = $1 AND entity_type = 'queue_entry' AND entity_id = $3)`,
      [auth.organizationId, entry.patient_id, entry.id, status.owed]);
    }
    return;
  }
  if (status.state === 'needs_price') throw Object.assign(new ConflictError(`${status.label}. The cashier cannot take this payment until billing sets the price (Billing, Pricing). The doctor in charge, the department head or an administrator may also allow service without payment.`), { code: 'PAYMENT_REQUIRED' });
  throw Object.assign(new ConflictError(`${status.label}. Send the patient to the cashier first, or ask the doctor in charge, the department head or an administrator to allow it.`), { code: 'PAYMENT_REQUIRED' });
}

/** "Allow without payment": doctor in charge, department head or admin; a reason is required. */
export async function allowUnpaid(auth: AuthContext, input: Record<string, unknown>) {
  const entityType = String(input.entityType ?? '');
  const entityId = String(input.entityId ?? '');
  const reason = String(input.reason ?? '').trim();
  if (!['queue_entry', 'medication_request'].includes(entityType)) throw new ValidationError('Choose what is being allowed.');
  if (!/^[0-9a-f-]{36}$/i.test(entityId)) throw new ValidationError('Choose what is being allowed.');
  if (reason.length < 3) throw new ValidationError('Give the reason for serving without payment.');
  return transaction(async (client) => {
    const actor = (await client.query<{ user_id: string; staff_id: string | null; is_admin: boolean; can_allow: boolean }>(`
      SELECT u.id AS user_id, s.id AS staff_id,
        EXISTS (SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.active AND r.code = 'admin' AND (ur.ends_at IS NULL OR ur.ends_at > now())) AS is_admin,
        EXISTS (SELECT 1 FROM hms.user_roles ur JOIN hms.role_permissions rp ON rp.role_id = ur.role_id JOIN hms.permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = u.id AND ur.active AND (ur.ends_at IS NULL OR ur.ends_at > now()) AND p.code = 'billing.clearance.serve_unpaid') AS can_allow
      FROM hms.app_users u LEFT JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId])).rows[0];
    if (!actor) throw new ForbiddenError('Your login is not linked to a staff record.');
    const target = entityType === 'queue_entry'
      ? (await client.query<{ patient_id: string; in_charge: string[] }>(`SELECT qe.patient_id, array_remove(ARRAY[qe.assigned_staff_id,
            (SELECT o.assigned_staff_id FROM hms.queue_entries o WHERE o.id::text = qe.metadata->>'fromEntryId')], NULL)::text[] AS in_charge
          FROM hms.queue_entries qe JOIN hms.queues q ON q.id = qe.queue_id JOIN hms.facilities f ON f.id = q.facility_id AND f.organization_id = $2 WHERE qe.id = $1`, [entityId, auth.organizationId])).rows[0]
      : (await client.query<{ patient_id: string; in_charge: string[] }>(`SELECT mr.patient_id, array_remove(ARRAY[mr.requested_by_staff_id], NULL)::text[] AS in_charge
          FROM hms.medication_requests mr JOIN hms.patients p ON p.id = mr.patient_id AND p.organization_id = $2 WHERE mr.id = $1`, [entityId, auth.organizationId])).rows[0];
    if (!target) throw new NotFoundError('That record was not found.');
    const basis = actor.is_admin ? 'admin' : actor.can_allow ? 'department_head' : actor.staff_id && target.in_charge.includes(actor.staff_id) ? 'doctor_in_charge' : null;
    if (!basis) throw new ForbiddenError('Only the doctor in charge, the department head or an administrator can allow service without payment.');
    const owed = (await client.query<{ owed: string }>(`SELECT coalesce(sum(CASE WHEN ec.status IN ('unbilled','reserved') THEN ec.total_amount ELSE coalesce(i.balance_amount, 0) END), 0)::text AS owed
      FROM hms.encounter_charges ec LEFT JOIN hms.invoices i ON i.id = ec.reserved_invoice_id
      WHERE ec.organization_id = $1 AND ec.patient_id = $2 AND ec.status <> 'reversed' AND (ec.status IN ('unbilled','reserved') OR i.status <> 'paid')`, [auth.organizationId, target.patient_id])).rows[0];
    const saved = (await client.query<{ id: string; created_at: string }>(`INSERT INTO hms.billing_clearances (organization_id, patient_id, kind, entity_type, entity_id, reason, basis, outstanding_amount, currency, approved_by_user_id, approved_by_staff_id)
      VALUES ($1, $2, 'serve_unpaid', $3, $4, $5, $6, $7, 'USD', $8, $9) RETURNING id, created_at`,
      [auth.organizationId, target.patient_id, entityType, entityId, reason.slice(0, 500), basis, owed?.owed ?? '0', actor.user_id, actor.staff_id])).rows[0];
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'billing.serve_unpaid.allowed', entityType: 'billing_clearance', entityId: saved.id,
      patientId: target.patient_id, newValues: { entityType, entityId, basis, outstanding: owed?.owed ?? '0' }, reason });
    return { id: saved.id, basis };
  });
}

/** Medicine dispensing (pharmacy is pay-first): allowed when paid, allowed unpaid, emergency or inpatient. */
export async function assertDispenseAllowed(client: PoolClient, organizationId: string, medicationRequestId: string | null) {
  if (!medicationRequestId) return;
  // Make sure the prescription's automatic charge exists before deciding.
  const owner = (await client.query<{ patient_id: string }>('SELECT patient_id FROM hms.medication_requests WHERE id = $1', [medicationRequestId])).rows[0];
  if (owner) { lastEnsured.delete(owner.patient_id); await refreshCharges(organizationId, [owner.patient_id]); }
  const row = (await client.query<{ patient_id: string; exempt: boolean; cleared: boolean; unpaid: number; charged: number }>(`
    SELECT mr.patient_id,
      (EXISTS (SELECT 1 FROM hms.admissions ad WHERE ad.patient_id = mr.patient_id AND ad.status = 'admitted')
        OR EXISTS (SELECT 1 FROM hms.encounters en WHERE en.id = mr.encounter_id AND en.encounter_type IN ('emergency', 'er', 'inpatient'))) AS exempt,
      EXISTS (SELECT 1 FROM hms.billing_clearances bc WHERE bc.organization_id = $1 AND bc.entity_type = 'medication_request' AND bc.entity_id = mr.id) AS cleared,
      (SELECT count(*) FROM hms.encounter_charges ec LEFT JOIN hms.invoices i ON i.id = ec.reserved_invoice_id WHERE ec.organization_id = $1 AND ec.source_type = 'medication_request' AND ec.source_id = mr.id
        AND ec.status <> 'reversed' AND (ec.status IN ('unbilled', 'reserved') OR i.status <> 'paid'))::int AS unpaid,
      (SELECT count(*) FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.source_type = 'medication_request' AND ec.source_id = mr.id AND ec.status <> 'reversed')::int AS charged
    FROM hms.medication_requests mr WHERE mr.id = $2`, [organizationId, medicationRequestId])).rows[0];
  if (!row || row.exempt || row.cleared || row.charged === 0 || row.unpaid === 0) return;
  throw Object.assign(new ConflictError('This prescription is not paid yet. Send the patient to the cashier, or ask the prescribing doctor, the department head or an administrator to allow it.'), { code: 'PAYMENT_REQUIRED' });
}

/** Pay status of one prescription (for the dispense dialog). */
export async function prescriptionPayStatus(organizationId: string, medicationRequestId: string) {
  const patient = (await query<{ patient_id: string }>('SELECT mr.patient_id FROM hms.medication_requests mr JOIN hms.patients p ON p.id = mr.patient_id AND p.organization_id = $1 WHERE mr.id = $2', [organizationId, medicationRequestId])).rows[0];
  if (!patient) throw new NotFoundError('Prescription was not found.');
  await refreshCharges(organizationId, [patient.patient_id]);
  try { await transaction((client) => assertDispenseAllowed(client, organizationId, medicationRequestId)); return { state: 'ok' as const }; }
  catch (error) { if ((error as { code?: string }).code === 'PAYMENT_REQUIRED') return { state: 'not_paid' as const, message: (error as Error).message }; throw error; }
}
