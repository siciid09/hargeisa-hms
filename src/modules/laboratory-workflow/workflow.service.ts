import type { PoolClient } from 'pg';
import { z } from 'zod';
import { query, transaction } from '@/lib/database';
import { NotFoundError, ConflictError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { allocateSpecimenCode } from '@/lib/specimen-code';
import { assertLabOrderTransition, assertSpecimenTransition, assertLabResultTransition, assertCorrectionReason, assertCriticalResultReadyToFinalize } from './transitions';
import { assessLabOrderCompletion } from './completion-readiness';

type Scope = { organizationId: string; authUserId: string; id: string };

const correctedItemSchema = z.object({
  analyteCode: z.string().trim().max(100).nullable().optional(),
  analyteName: z.string().trim().min(1).max(255),
  valueNumeric: z.number().finite().nullable().optional(),
  valueText: z.string().trim().max(2000).nullable().optional(),
  unit: z.string().trim().max(100).nullable().optional(),
  referenceLow: z.number().finite().nullable().optional(),
  referenceHigh: z.number().finite().nullable().optional(),
  referenceText: z.string().trim().max(1000).nullable().optional(),
  interpretation: z.string().trim().max(1000).nullable().optional(),
  abnormalFlag: z.string().trim().max(100).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
}).superRefine((item, ctx) => {
  if ((item.valueNumeric === null || item.valueNumeric === undefined) && (item.valueText === null || item.valueText === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['valueNumeric'], message: 'A numeric or text result value is required.' });
  }
  if (item.referenceLow != null && item.referenceHigh != null && item.referenceLow > item.referenceHigh) {
    ctx.addIssue({ code: 'custom', path: ['referenceLow'], message: 'The lower reference range cannot exceed the upper range.' });
  }
});

const correctionSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
  resultText: z.string().max(10000).nullable().optional(),
  conclusion: z.string().max(10000).nullable().optional(),
  items: z.array(correctedItemSchema).min(1).max(500).optional(),
});

async function staffForActor(client: PoolClient, organizationId: string, authUserId: string) {
  const result = await client.query<{ id: string }>(`
    SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1 AND s.organization_id=$2 LIMIT 1
  `, [authUserId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Authenticated staff member was not found in this organization.');
  return result.rows[0].id;
}

export async function transitionOrder(scope: Scope, next: 'submitted' | 'in_progress' | 'completed' | 'cancelled', reason?: string) {
  return transaction((client) => transitionOrderInTransaction(client, scope, next, reason));
}

async function loadCompletionSnapshot(client: PoolClient, scope: Scope, lockRows: boolean) {
  const lock = lockRows ? ' FOR UPDATE' : '';
  const found = await client.query<Record<string, unknown>>(`
    SELECT lo.*, p.organization_id FROM hms.lab_orders lo
    JOIN hms.patients p ON p.id=lo.patient_id
    WHERE lo.id=$1 AND p.organization_id=$2${lockRows ? ' FOR UPDATE OF lo' : ''}
  `, [scope.id, scope.organizationId]);
  const order = found.rows[0];
  if (!order) throw new NotFoundError('Laboratory order not found.');

  const items = await client.query<Record<string, unknown>>(`
    SELECT oi.* FROM hms.lab_order_items oi
    WHERE oi.lab_order_id=$1 ORDER BY oi.created_at,oi.id${lock}
  `, [scope.id]);
  const results = await client.query<Record<string, unknown>>(`
    SELECT lr.id,lr.lab_order_item_id,lr.specimen_id,lr.result_status,lr.verified_by_staff_id,lr.verified_at
    FROM hms.lab_results lr
    WHERE lr.lab_order_id=$1 AND lr.patient_id=$2 ORDER BY lr.created_at,lr.id${lock}
  `, [scope.id, order.patient_id]);
  const specimens = await client.query<Record<string, unknown>>(`
    SELECT s.id,s.patient_id,s.lab_order_id,s.specimen_type,s.status
    FROM hms.specimens s JOIN hms.patients p ON p.id=s.patient_id
    WHERE s.lab_order_id=$1 AND s.patient_id=$2 AND p.organization_id=$3
    ORDER BY s.created_at,s.id${lock}
  `, [scope.id, order.patient_id, scope.organizationId]);
  const itemIds = items.rows.map((item) => String(item.id));
  const cancellationAudits = itemIds.length ? await client.query<Record<string, unknown>>(`
    SELECT entity_id,user_id,reason FROM hms.audit_logs
    WHERE organization_id=$1 AND action='lab_order_item.cancelled'
      AND entity_type='lab_order_item' AND entity_id::text=ANY($2::text[])
  `, [scope.organizationId, itemIds]) : { rows: [] };

  return {
    order,
    items: items.rows,
    results: results.rows,
    specimens: specimens.rows,
    itemCancellationAudits: cancellationAudits.rows,
  };
}

export async function getLabOrderCompletionReadiness(scope: Scope) {
  return transaction(async (client) => {
    await client.query('SET TRANSACTION READ ONLY');
    const snapshot = await loadCompletionSnapshot(client, scope, false);
    return assessLabOrderCompletion(snapshot);
  });
}

export async function transitionOrderInTransaction(
  client: PoolClient,
  scope: Scope,
  next: 'submitted' | 'in_progress' | 'completed' | 'cancelled',
  reason?: string,
) {
  const found = await client.query<Record<string, unknown>>(`
    SELECT lo.* FROM hms.lab_orders lo JOIN hms.patients p ON p.id=lo.patient_id
    WHERE lo.id=$1 AND p.organization_id=$2 FOR UPDATE OF lo
  `, [scope.id, scope.organizationId]);
  const row = found.rows[0];
  if (!row) throw new NotFoundError('Laboratory order not found.');
  try { assertLabOrderTransition(String(row.status), next); }
  catch { throw new ConflictError(`Laboratory order cannot move from ${String(row.status)} to ${next}.`); }
  if (next === 'cancelled' && !reason?.trim()) throw new ValidationError('A cancellation reason is required.');

  if (next === 'completed') {
    const snapshot = await loadCompletionSnapshot(client, scope, true);
    const readiness = assessLabOrderCompletion(snapshot);
    if (!readiness.canComplete) {
      throw new ConflictError(`Laboratory order cannot be completed: ${readiness.blockers.join(' ')}`);
    }
  }

  const updated = await client.query(`
    UPDATE hms.lab_orders SET status=$2,
      submitted_at=CASE WHEN $2='submitted' THEN now() ELSE submitted_at END,
      completed_at=CASE WHEN $2='completed' THEN now() ELSE completed_at END,
      cancelled_at=CASE WHEN $2='cancelled' THEN now() ELSE cancelled_at END,
      cancellation_reason=CASE WHEN $2='cancelled' THEN $3 ELSE cancellation_reason END
    WHERE id=$1 RETURNING *
  `, [scope.id, next, reason?.trim() ?? null]);
  await client.query(`
    UPDATE hms.lab_order_items SET status=$2,updated_at=now()
    WHERE lab_order_id=$1 AND status <> 'cancelled' AND status <> $2
  `, [scope.id, next]);
  await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
    patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
    action: `lab_order.${next}`, entityType: 'lab_order', entityId: scope.id,
    oldValues: { status: row.status }, newValues: { status: next }, reason: reason?.trim() });
  return updated.rows[0];
}

export async function cancelLabOrderItem(scope: Scope, labOrderItemId: string, reason: string) {
  const trimmedReason = reason.trim();
  if (!trimmedReason) throw new ValidationError('A cancellation reason is required.');
  return transaction((client) => cancelLabOrderItemInTransaction(client, scope, labOrderItemId, trimmedReason));
}

export async function cancelLabOrderItemInTransaction(client: PoolClient, scope: Scope, labOrderItemId: string, trimmedReason: string) {
  const reason = trimmedReason.trim();
  if (!reason) throw new ValidationError('A cancellation reason is required.');

  const found = await client.query<Record<string, unknown>>(`
    SELECT lo.* FROM hms.lab_orders lo JOIN hms.patients p ON p.id=lo.patient_id
    WHERE lo.id=$1 AND p.organization_id=$2 FOR UPDATE OF lo
  `, [scope.id, scope.organizationId]);
  const order = found.rows[0];
  if (!order) throw new NotFoundError('Laboratory order not found.');
  if (order.status !== 'in_progress') throw new ConflictError('A test item can only be cancelled while its order is in progress.');

  const itemResult = await client.query<Record<string, unknown>>(`
    SELECT * FROM hms.lab_order_items WHERE id=$1 AND lab_order_id=$2 FOR UPDATE
  `, [labOrderItemId, scope.id]);
  const item = itemResult.rows[0];
  if (!item) throw new NotFoundError('Laboratory test item not found.');
  if (item.status === 'cancelled') throw new ConflictError('This test item is already cancelled.');

  const finalizedResult = await client.query(`
    SELECT 1 FROM hms.lab_results
    WHERE lab_order_item_id=$1 AND result_status IN ('final','corrected') LIMIT 1
  `, [labOrderItemId]);
  if (finalizedResult.rows.length) {
    throw new ConflictError('A test item with a final or corrected result cannot be cancelled.');
  }

  await staffForActor(client, scope.organizationId, scope.authUserId);
  const updated = await client.query(`
    UPDATE hms.lab_order_items SET status='cancelled',updated_at=now()
    WHERE id=$1 AND lab_order_id=$2 RETURNING *
  `, [labOrderItemId, scope.id]);
  await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
    patientId: String(order.patient_id), encounterId: order.encounter_id ? String(order.encounter_id) : undefined,
    action: 'lab_order_item.cancelled', entityType: 'lab_order_item', entityId: labOrderItemId,
    oldValues: { status: item.status }, newValues: { status: 'cancelled' }, reason });

  const remaining = await client.query<{ remaining: string }>(`
    SELECT count(*)::text AS remaining FROM hms.lab_order_items
    WHERE lab_order_id=$1 AND status <> 'cancelled'
  `, [scope.id]);
  let parentOrder = order;
  if (Number(remaining.rows[0]?.remaining ?? 0) === 0) {
    const cancelled = await client.query(`
      UPDATE hms.lab_orders SET status='cancelled',cancelled_at=now(),cancellation_reason=$2
      WHERE id=$1 AND status='in_progress' RETURNING *
    `, [scope.id, reason]);
    if (!cancelled.rows[0]) throw new ConflictError('The order changed while cancelling its final test item.');
    parentOrder = cancelled.rows[0];
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(order.patient_id), encounterId: order.encounter_id ? String(order.encounter_id) : undefined,
      action: 'lab_order.cancelled', entityType: 'lab_order', entityId: scope.id,
      oldValues: { status: order.status }, newValues: { status: 'cancelled', reason: 'all_test_items_cancelled' }, reason });
  }

  return { item: updated.rows[0], order: parentOrder };
}

export async function transitionSpecimen(scope: Scope, next: 'collected' | 'received' | 'processing' | 'processed' | 'rejected', reason?: string) {
  return transaction(async (client) => {
    const found = await client.query<Record<string, unknown>>(`
      SELECT s.* FROM hms.specimens s JOIN hms.patients p ON p.id=s.patient_id
      WHERE s.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [scope.id, scope.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Specimen not found.');
    try { assertSpecimenTransition(String(row.status), next, reason); }
    catch (error) { throw new ConflictError(error instanceof Error ? error.message : 'Invalid specimen transition.'); }
    const staffId = await staffForActor(client, scope.organizationId, scope.authUserId);
    if (next === 'rejected' && !reason?.trim()) throw new ValidationError('A rejection reason is required.');
    const patch: Record<string, unknown> = { status: next };
    if (next === 'collected') Object.assign(patch, { collected_by_staff_id: staffId, collected_at: new Date().toISOString() });
    // Older specimens registered before codes existed get their tube code at collection.
    if (next === 'collected' && !row.accession_number) patch.accession_number = await allocateSpecimenCode(client);
    if (next === 'received') Object.assign(patch, { received_by_staff_id: staffId, received_at: new Date().toISOString() });
    if (next === 'processing') Object.assign(patch, { processing_by_staff_id: staffId, processing_at: new Date().toISOString() });
    if (next === 'processed') Object.assign(patch, { processed_by_staff_id: staffId, processed_at: new Date().toISOString() });
    if (next === 'rejected') Object.assign(patch, { rejected_by_staff_id: staffId, rejected_at: new Date().toISOString(), rejection_reason: reason!.trim() });
    const fields = Object.keys(patch);
    const values = Object.values(patch);
    const set = fields.map((field, index) => `${field}=$${index + 2}`).join(',');
    const updated = await client.query(`UPDATE hms.specimens SET ${set}, updated_at=now() WHERE id=$1 RETURNING *`, [scope.id, ...values]);
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
      action: `specimen.${next}`, entityType: 'specimen', entityId: scope.id,
      oldValues: { status: row.status }, newValues: { ...patch }, reason: reason?.trim() });
    return updated.rows[0];
  });
}

export async function releaseResult(scope: Scope, next: 'preliminary' | 'final' | 'cancelled', reason?: string) {
  return transaction((client) => releaseResultInTransaction(client, scope, next, reason));
}

export async function releaseResultInTransaction(client: PoolClient, scope: Scope, next: 'preliminary' | 'final' | 'cancelled', reason?: string) {
    const found = await client.query<Record<string, unknown>>(`
      SELECT lr.* FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [scope.id, scope.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Laboratory result not found.');
    try { assertLabResultTransition(String(row.result_status), next); }
    catch { throw new ConflictError(`Laboratory result cannot move from ${String(row.result_status)} to ${next}.`); }
    if (next === 'final') {
      try { assertCriticalResultReadyToFinalize(typeof row.critical_result === 'boolean' ? row.critical_result : null, {
        at: row.critical_notified_at,
        recipient: row.critical_notified_to_staff_id,
        actor: row.critical_notified_by_staff_id,
        method: row.critical_notification_method,
      }); }
      catch { throw new ValidationError('A critical result must be notified before finalization.'); }
    }
    if (next === 'cancelled' && !reason?.trim()) throw new ValidationError('A cancellation reason is required.');
    const staffId = next === 'final' ? await staffForActor(client, scope.organizationId, scope.authUserId) : null;
    const updated = await client.query(`
      UPDATE hms.lab_results SET result_status=$2,
        resulted_at=CASE WHEN $2='preliminary' THEN COALESCE(resulted_at,now()) ELSE resulted_at END,
        verified_by_staff_id=CASE WHEN $2='final' THEN $3::uuid ELSE verified_by_staff_id END,
        verified_at=CASE WHEN $2='final' THEN now() ELSE verified_at END,
        cancelled_at=CASE WHEN $2='cancelled' THEN now() ELSE cancelled_at END,
        cancellation_reason=CASE WHEN $2='cancelled' THEN $4 ELSE cancellation_reason END,
        updated_at=now() WHERE id=$1 RETURNING *
    `, [scope.id, next, staffId, reason?.trim() ?? null]);
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
      action: `lab_result.${next}`, entityType: 'lab_result', entityId: scope.id,
      oldValues: { resultStatus: row.result_status }, newValues: { resultStatus: next, verifiedByStaffId: staffId }, reason: reason?.trim() });
    return updated.rows[0];
}

export async function correctFinalResult(scope: Scope, input: unknown) {
  const parsed = correctionSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid result correction.', parsed.error.flatten());
  const correction = parsed.data;
  try { assertCorrectionReason(correction.reason); }
  catch { throw new ValidationError('A correction reason is required.'); }
  return transaction(async (client) => {
    const found = await client.query<Record<string, unknown>>(`
      SELECT lr.* FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [scope.id, scope.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Laboratory result not found.');
    if (row.result_status !== 'final' && row.result_status !== 'corrected') throw new ConflictError('Only a finalized result can be corrected.');
    const staffId = await staffForActor(client, scope.organizationId, scope.authUserId);
    const items = await client.query('SELECT * FROM hms.lab_result_items WHERE lab_result_id=$1 ORDER BY sort_order,id', [scope.id]);
    const currentVersion = Number(row.version_number ?? 1);
    const snapshot = { result: row, items: items.rows, originalStatus: row.result_status, versionNumber: currentVersion };
    const narrativeChanged = (correction.resultText !== undefined && correction.resultText !== row.result_text)
      || (correction.conclusion !== undefined && correction.conclusion !== row.conclusion);
    const correctedItems = correction.items?.map((item, index) => ({
      analyte_code: item.analyteCode ?? null,
      analyte_name: item.analyteName,
      value_numeric: item.valueNumeric == null ? null : Number(item.valueNumeric),
      value_text: item.valueText ?? null,
      unit: item.unit ?? null,
      reference_low: item.referenceLow == null ? null : Number(item.referenceLow),
      reference_high: item.referenceHigh == null ? null : Number(item.referenceHigh),
      reference_text: item.referenceText ?? null,
      interpretation: item.interpretation ?? null,
      abnormal_flag: item.abnormalFlag ?? null,
      sort_order: item.sortOrder ?? index,
    }));
    const previousItems = items.rows.map((item, index) => ({
      analyte_code: item.analyte_code ?? null,
      analyte_name: item.analyte_name,
      value_numeric: item.value_numeric == null ? null : Number(item.value_numeric),
      value_text: item.value_text ?? null,
      unit: item.unit ?? null,
      reference_low: item.reference_low == null ? null : Number(item.reference_low),
      reference_high: item.reference_high == null ? null : Number(item.reference_high),
      reference_text: item.reference_text ?? null,
      interpretation: item.interpretation ?? null,
      abnormal_flag: item.abnormal_flag ?? null,
      sort_order: item.sort_order ?? index,
    }));
    const analytesChanged = correctedItems !== undefined && JSON.stringify(correctedItems) !== JSON.stringify(previousItems);
    if (!narrativeChanged && !analytesChanged) throw new ValidationError('A correction must change result content, including analyte values when those are being corrected.');
    await client.query(`
      INSERT INTO hms.lab_result_versions(lab_result_id,version_number,snapshot,correction_reason,actor_staff_id)
      VALUES($1,$2,$3::jsonb,$4,$5)
    `, [scope.id, currentVersion, JSON.stringify(snapshot), correction.reason, staffId]);
    const updated = await client.query(`
      UPDATE hms.lab_results SET result_status='corrected', version_number=$2, correction_reason=$3, corrected_at=now(), corrected_by_staff_id=$4,
        result_text=CASE WHEN $5::boolean THEN $6::text ELSE result_text END,
        conclusion=CASE WHEN $7::boolean THEN $8::text ELSE conclusion END, updated_at=now()
      WHERE id=$1 RETURNING *
    `, [scope.id, currentVersion + 1, correction.reason, staffId,
      correction.resultText !== undefined, correction.resultText ?? null,
      correction.conclusion !== undefined, correction.conclusion ?? null]);
    if (correction.items !== undefined) {
      await client.query('DELETE FROM hms.lab_result_items WHERE lab_result_id=$1', [scope.id]);
      for (const [index, item] of correction.items.entries()) {
        await client.query(`
          INSERT INTO hms.lab_result_items(
            lab_result_id,analyte_code,analyte_name,value_numeric,value_text,unit,
            reference_low,reference_high,reference_text,interpretation,abnormal_flag,sort_order
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [scope.id,item.analyteCode ?? null,item.analyteName,item.valueNumeric ?? null,item.valueText ?? null,item.unit ?? null,
          item.referenceLow ?? null,item.referenceHigh ?? null,item.referenceText ?? null,item.interpretation ?? null,item.abnormalFlag ?? null,item.sortOrder ?? index]);
      }
    }
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
      action: 'lab_result.corrected', entityType: 'lab_result', entityId: scope.id,
      oldValues: snapshot, newValues: { resultStatus: 'corrected', versionNumber: currentVersion + 1,
        resultText: correction.resultText, conclusion: correction.conclusion, items: correction.items }, reason: correction.reason });
    return updated.rows[0];
  });
}

export async function recordCriticalNotification(scope: Scope, input: { recipientStaffId: string; method: string; notes?: string }) {
  return transaction(async (client) => {
    const found = await client.query<Record<string, unknown>>(`
      SELECT lr.* FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [scope.id, scope.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Laboratory result not found.');
    if (!row.critical_result) throw new ConflictError('Only a designated critical result can be notified.');
    if (row.result_status === 'final' || row.result_status === 'corrected' || row.result_status === 'cancelled') throw new ConflictError('Critical notification must be recorded before finalization or cancellation.');
    const staffId = await staffForActor(client, scope.organizationId, scope.authUserId);
    const recipient = await client.query('SELECT id FROM hms.staff WHERE id=$1 AND organization_id=$2', [input.recipientStaffId, scope.organizationId]);
    if (!recipient.rows[0]) throw new NotFoundError('Notification recipient was not found in this organization.');
    if (!input.method?.trim()) throw new ValidationError('A notification method is required.');
    const updated = await client.query(`
      UPDATE hms.lab_results SET critical_notified_to_staff_id=$2, critical_notified_at=now(), critical_notified_by_staff_id=$3,
        critical_notification_method=$4, critical_notification_notes=$5, updated_at=now() WHERE id=$1 RETURNING *
    `, [scope.id, input.recipientStaffId, staffId, input.method.trim(), input.notes?.trim() ?? null]);
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
      action: 'lab_result.critical_notified', entityType: 'lab_result', entityId: scope.id,
      oldValues: { notifiedAt: row.critical_notified_at, recipientStaffId: row.critical_notified_to_staff_id },
      newValues: { recipientStaffId: input.recipientStaffId, method: input.method.trim(), notes: input.notes?.trim() ?? null } });
    return updated.rows[0];
  });
}

export async function designateCriticalResult(scope: Scope) {
  return transaction(async (client) => {
    const found = await client.query<Record<string, unknown>>(`
      SELECT lr.* FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [scope.id, scope.organizationId]);
    const row = found.rows[0];
    if (!row) throw new NotFoundError('Laboratory result not found.');
    if (row.result_status === 'final' || row.result_status === 'corrected') throw new ConflictError('A finalized result cannot be changed.');
    const updated = await client.query('UPDATE hms.lab_results SET critical_result=true, updated_at=now() WHERE id=$1 RETURNING *', [scope.id]);
    await writeAuditEvent(client, { organizationId: scope.organizationId, authUserId: scope.authUserId,
      patientId: String(row.patient_id), encounterId: row.encounter_id ? String(row.encounter_id) : undefined,
      action: 'lab_result.critical_designated', entityType: 'lab_result', entityId: scope.id,
      oldValues: { criticalResult: row.critical_result }, newValues: { criticalResult: true } });
    const alerted = row.critical_result ? [] : await alertCriticalResult(client, scope.organizationId, scope.authUserId, scope.id);
    return { ...updated.rows[0], alerted };
  });
}

/** Owner decision 2026-11-30: a critical result alerts, in the app and at once, the doctor who ordered the
 *  test and the active heads of the department that asked for it. Returns the names alerted. Phoning and
 *  recording the call stays required before verifying. */
export async function alertCriticalResult(client: PoolClient, organizationId: string, authUserId: string, resultId: string): Promise<string[]> {
  const people = await client.query<{ name: string }>(`
    WITH r AS (
      SELECT lr.id, lr.patient_id, lr.encounter_id, lo.id AS order_id, sr.facility_id,
        COALESCE(sr.requested_department_id, en.department_id) AS department_id, sr.requested_by_staff_id,
        COALESCE(oi.test_name_snapshot, 'Laboratory test') AS test_name,
        CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name, p.medical_record_number AS mrn
      FROM hms.lab_results lr JOIN hms.patients p ON p.id = lr.patient_id AND p.organization_id = $1
      JOIN hms.lab_orders lo ON lo.id = lr.lab_order_id
      LEFT JOIN hms.service_requests sr ON sr.id = lo.service_request_id
      LEFT JOIN hms.encounters en ON en.id = COALESCE(lr.encounter_id, lo.encounter_id, sr.encounter_id)
      LEFT JOIN hms.lab_order_items oi ON oi.id = lr.lab_order_item_id
      WHERE lr.id = $2),
    actor AS (SELECT s.id, s.user_id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $1 WHERE u.auth_user_id = $3 LIMIT 1),
    target AS (
      SELECT DISTINCT s.id, s.user_id, COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) AS name
      FROM hms.staff s JOIN hms.app_users u ON u.id = s.user_id AND u.status = 'active' CROSS JOIN r
      WHERE s.organization_id = $1 AND lower(btrim(s.employment_status)) = 'active' AND (
        s.id = r.requested_by_staff_id
        OR (r.requested_by_staff_id IS NULL AND s.user_id = (SELECT a.user_id FROM hms.audit_logs a WHERE a.organization_id = $1 AND a.action = 'lab_order.created' AND a.entity_type = 'lab_order' AND a.entity_id::text = r.order_id::text ORDER BY a.occurred_at LIMIT 1))
        OR (r.department_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM hms.user_roles ur JOIN hms.roles ro ON ro.id = ur.role_id AND ro.code = 'department-head'
          WHERE ur.user_id = s.user_id AND ur.active AND (ur.starts_at IS NULL OR ur.starts_at <= now()) AND (ur.ends_at IS NULL OR ur.ends_at > now())
            AND (ur.department_id = r.department_id OR (ur.department_id IS NULL AND EXISTS (
              SELECT 1 FROM hms.staff_department_assignments sa WHERE sa.staff_id = s.id AND sa.active AND sa.department_id = r.department_id AND (sa.ends_at IS NULL OR sa.ends_at > now()))))))))
    , sent AS (
      INSERT INTO hms.notifications (organization_id, facility_id, recipient_user_id, recipient_staff_id, notification_type, title, body, priority, channel, status,
        source_domain, source_entity_type, source_entity_id, action_path, action_label, created_by_user_id, created_by_staff_id, metadata)
      SELECT $1, NULL, t.user_id, t.id, 'laboratory.critical_result', left('CRITICAL: ' || r.test_name || ', ' || r.patient_name, 180),
        left('Critical laboratory result for ' || r.patient_name || ' (' || r.mrn || '): ' || r.test_name || '. Not verified yet. Act now; the laboratory will also phone you.', 2000),
        'urgent', 'in_app', 'unread', 'laboratory', 'lab_result', r.id, '/laboratory?resultId=' || r.id, 'Open the result', a.user_id, a.id, '{}'::jsonb
      FROM target t CROSS JOIN r CROSS JOIN actor a RETURNING recipient_staff_id)
    SELECT t.name FROM target t WHERE t.id IN (SELECT recipient_staff_id FROM sent) ORDER BY t.name`, [organizationId, resultId, authUserId]);
  await writeAuditEvent(client, { organizationId, authUserId, action: 'lab_result.critical_alert_sent', entityType: 'lab_result', entityId: resultId, newValues: { alerted: people.rows.map((p) => p.name) } });
  return people.rows.map((p) => p.name);
}

export async function getResultVersions(organizationId: string, labResultId: string) {
  const result = await query(`
    SELECT v.id,v.lab_result_id,v.version_number,v.snapshot,v.correction_reason,v.created_at,
      v.actor_staff_id,COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',s.first_name,s.last_name)),''),s.display_name) AS actor_name
    FROM hms.lab_result_versions v
    JOIN hms.lab_results lr ON lr.id=v.lab_result_id
    JOIN hms.patients p ON p.id=lr.patient_id
    LEFT JOIN hms.staff s ON s.id=v.actor_staff_id
    WHERE v.lab_result_id=$1 AND p.organization_id=$2
    ORDER BY v.version_number DESC
  `, [labResultId, organizationId]);
  const exists = await query(`
    SELECT 1 FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id WHERE lr.id=$1 AND p.organization_id=$2
  `, [labResultId, organizationId]);
  if (!exists.rows.length) throw new NotFoundError('Laboratory result not found.');
  return result.rows;
}
