// Organization-wide procedure work list and lifecycle actions.
//   GET  /api/v1/procedures                                  (procedures.read)
//   POST /api/v1/procedures/{id}/actions/{start|complete|cancel|mark_error}
// Each action locks the row, refuses concurrent changes, fills performed times and the
// performer, and writes an audit entry in the same transaction. Records are never deleted
// by the lifecycle; a wrong completed record is marked entered_in_error.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import { mapProcedureRowToDomain, type ProcedureRow } from './procedure.mapper';
import {
  OPEN_PROCEDURE_STATUSES,
  PROCEDURE_ACTION_RULES,
  PROCEDURE_STATUSES,
  appendProcedureNote,
  isProcedureAction,
  planProcedureTransition,
  type ProcedureAction,
} from './procedure.workflow';

export const procedureQueueSchema = z.object({
  status: z.enum(['open', ...PROCEDURE_STATUSES]).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  performerStaffId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  q: z.string().trim().max(255).optional(),
  /** Open one record by id (deep links from other pages). */
  id: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type ProcedureQueueFilters = z.infer<typeof procedureQueueSchema>;

const PROCEDURE_COLUMNS = `pr.id, pr.patient_id, pr.encounter_id, pr.service_request_id, pr.code_system, pr.code, pr.name,
  pr.status, pr.performed_start, pr.performed_end, pr.performer_staff_id, pr.location_id, pr.reason, pr.outcome,
  pr.complications, pr.note, pr.metadata`;

/** WHERE clause for the queue; exported for unit tests. The date window applies to the performed start. */
export function buildProcedureQueueWhere(organizationId: string, filters: ProcedureQueueFilters) {
  const values: unknown[] = [organizationId];
  const clauses = ['p.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (filters.id) add('pr.id = $?', filters.id);
  if (filters.status === 'open') add('pr.status = ANY($?::text[])', [...OPEN_PROCEDURE_STATUSES]);
  else if (filters.status) add('pr.status = $?', filters.status);
  if (filters.from) add('pr.performed_start >= $?::timestamptz', filters.from);
  if (filters.to) add('pr.performed_start <= $?::timestamptz', filters.to);
  if (filters.performerStaffId) add('pr.performer_staff_id = $?', filters.performerStaffId);
  if (filters.patientId) add('pr.patient_id = $?', filters.patientId);
  if (filters.q) {
    add(`(pr.name ILIKE $? OR pr.code ILIKE $? OR pr.reason ILIKE $? OR p.medical_record_number ILIKE $?
      OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $?)`, `%${filters.q}%`);
  }
  return { where: clauses.join(' AND '), values };
}

type QueueRow = ProcedureRow & {
  patient_name: string | null; patient_mrn: string | null; performer_name: string | null; location_name: string | null; total_count: string | number;
};

export async function listProcedureQueue(organizationId: string, rawFilters: unknown) {
  const parsed = procedureQueueSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid procedure filters.', parsed.error.issues);
  const filters = parsed.data;
  if (filters.from && filters.to && filters.from > filters.to) throw new ValidationError('from must be earlier than or equal to to.');
  const { where, values } = buildProcedureQueueWhere(organizationId, filters);
  values.push(filters.limit, (filters.page - 1) * filters.limit);
  const result = await query<QueueRow>(`
    SELECT ${PROCEDURE_COLUMNS},
      p.medical_record_number AS patient_mrn,
      NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
      NULLIF(concat_ws(' ', s.first_name, s.last_name), '') AS performer_name,
      l.name AS location_name,
      COUNT(*) OVER() AS total_count
    FROM hms.procedures pr
    JOIN hms.patients p ON p.id = pr.patient_id
    LEFT JOIN hms.staff s ON s.id = pr.performer_staff_id AND s.organization_id = p.organization_id
    LEFT JOIN hms.locations l ON l.id = pr.location_id
    WHERE ${where}
    ORDER BY
      CASE pr.status WHEN 'in_progress' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
      CASE WHEN pr.status IN ('scheduled','in_progress') THEN pr.performed_start END ASC NULLS LAST,
      pr.performed_start DESC NULLS LAST, pr.id DESC
    LIMIT $${values.length - 1} OFFSET $${values.length}
  `, values);
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  const data = result.rows.map((row) => ({
    ...mapProcedureRowToDomain(row),
    patientName: row.patient_name, patientMrn: row.patient_mrn, performerName: row.performer_name, locationName: row.location_name,
  }));
  return { data, meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit) } };
}

const actionBodySchema = z.object({
  reason: z.string().trim().max(2000).nullable().optional(),
  outcome: z.string().trim().max(2000).nullable().optional(),
  complications: z.string().trim().max(2000).nullable().optional(),
}).strict();

async function lockProcedure(client: PoolClient, procedureId: string, organizationId: string) {
  const result = await client.query<ProcedureRow>(`
    SELECT ${PROCEDURE_COLUMNS}
    FROM hms.procedures pr JOIN hms.patients p ON p.id = pr.patient_id
    WHERE pr.id = $1 AND p.organization_id = $2
    FOR UPDATE OF pr
  `, [procedureId, organizationId]);
  return result.rows[0] ?? null;
}

async function actorStaffId(client: PoolClient, organizationId: string, authUserId: string) {
  const result = await client.query<{ id: string }>(`
    SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1 ORDER BY s.updated_at DESC, s.id LIMIT 1
  `, [authUserId, organizationId]);
  return result.rows[0]?.id ?? null;
}

const iso = (value: string | Date | null) => (value == null ? null : value instanceof Date ? value.toISOString() : value);

export async function transitionProcedure(
  organizationId: string, authUserId: string, procedureId: string, action: ProcedureAction, body: unknown, now: Date = new Date(),
) {
  if (!z.uuid().safeParse(procedureId).success) throw new ValidationError('Procedure id must be a valid identifier.');
  const parsed = actionBodySchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid procedure action data.', parsed.error.issues);

  return transaction(async (client) => {
    const current = await lockProcedure(client, procedureId, organizationId);
    if (!current) throw new NotFoundError(`Procedure '${procedureId}' was not found in this organization.`);
    const planned = planProcedureTransition(
      { status: current.status, performedStart: iso(current.performed_start), performedEnd: iso(current.performed_end) },
      action, parsed.data, now,
    );
    if (!planned.ok) {
      if (planned.code === 'INVALID_TRANSITION') throw new ConflictError(planned.message);
      throw new ValidationError(planned.message);
    }
    const plan = planned.plan;
    const performer = (action === 'start' || action === 'complete') && !current.performer_staff_id
      ? await actorStaffId(client, organizationId, authUserId)
      : null;
    const updated = await client.query<ProcedureRow>(`
      UPDATE hms.procedures pr
      SET status = $3,
          performed_start = CASE WHEN $4::boolean THEN $5::timestamptz ELSE pr.performed_start END,
          performed_end = CASE WHEN $6::boolean THEN $5::timestamptz ELSE pr.performed_end END,
          performer_staff_id = COALESCE(pr.performer_staff_id, $7::uuid),
          outcome = COALESCE($8, pr.outcome),
          complications = COALESCE($9, pr.complications),
          note = $10
      WHERE pr.id = $1 AND pr.status = $2
      RETURNING ${PROCEDURE_COLUMNS.replaceAll('pr.', '')}
    `, [procedureId, current.status, plan.to, plan.setPerformedStart, now.toISOString(), plan.setPerformedEnd,
      performer, plan.outcome ?? null, plan.complications ?? null, appendProcedureNote(current.note, plan.noteLine)]);
    const row = updated.rows[0];
    if (!row) throw new ConflictError('This procedure was changed by someone else. Reload and try again.');

    await writeAuditEvent(client, {
      organizationId, authUserId,
      action: `procedure.${action}`, entityType: 'procedures', entityId: procedureId,
      patientId: current.patient_id, encounterId: current.encounter_id ?? undefined,
      oldValues: { status: current.status },
      newValues: { status: row.status, performedStart: iso(row.performed_start), performedEnd: iso(row.performed_end) },
      reason: parsed.data.reason?.trim() || undefined,
    });
    return mapProcedureRowToDomain(row);
  });
}

export async function procedureQueueHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.PROCEDURES.READ);
    const result = await listProcedureQueue(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function procedureActionHandler(req: NextRequest, { procedureId, action }: { procedureId: string; action: string }) {
  try {
    if (!isProcedureAction(action)) throw new NotFoundError(`Unknown procedure action '${action}'.`);
    const rule = PROCEDURE_ACTION_RULES[action];
    const auth = await requirePermission(req, rule.permission === 'procedures.delete' ? PERMISSIONS.PROCEDURES.DELETE : PERMISSIONS.PROCEDURES.UPDATE);
    const text = await req.text();
    let body: unknown = {};
    if (text.trim()) {
      try { body = JSON.parse(text); } catch { throw new ValidationError('Invalid JSON request body.'); }
    }
    return successResponse(await transitionProcedure(auth.organizationId, auth.userId, procedureId, action, body));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
