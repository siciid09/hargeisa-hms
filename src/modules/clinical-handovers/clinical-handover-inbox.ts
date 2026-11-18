// Clinical handover inbox: GET /api/v1/clinical-handovers/inbox?box=to_me|from_me|unacknowledged|all
// The caller's staff identity is resolved server-side, so "to me" can't be spoofed.
// Acknowledgement stays on POST /api/v1/nursing/handovers/{id}/acknowledgement (recipient only, audited).
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { resolveActorStaffId } from '@/modules/audit/audit.writer';

export const HANDOVER_BOXES = ['to_me', 'from_me', 'unacknowledged', 'all'] as const;

export const handoverInboxSchema = z.object({
  box: z.enum(HANDOVER_BOXES).default('to_me'),
  pending: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(255).optional(),
  /** Open one record by id (deep links from other pages). */
  id: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type HandoverInboxFilters = z.infer<typeof handoverInboxSchema>;

/** WHERE clause; exported for unit tests. `staffId` is the caller's own staff id. */
export function buildHandoverInboxWhere(organizationId: string, staffId: string | null, filters: HandoverInboxFilters) {
  const values: unknown[] = [organizationId];
  const clauses = ['p.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (filters.id) add('ch.id = $?', filters.id);
  if (filters.box === 'to_me' || filters.box === 'from_me') {
    if (!staffId) throw new ForbiddenError('Your account must be linked to organization staff to use the handover inbox.');
    add(filters.box === 'to_me' ? 'ch.to_staff_id = $?' : 'ch.from_staff_id = $?', staffId);
  }
  if (filters.box === 'unacknowledged' || filters.pending === 'true') clauses.push('ch.acknowledged_at IS NULL');
  if (filters.pending === 'false') clauses.push('ch.acknowledged_at IS NOT NULL');
  if (filters.q) {
    add(`(ch.handover_type ILIKE $? OR ch.situation ILIKE $? OR ch.pending_items ILIKE $? OR p.medical_record_number ILIKE $?
      OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $?)`, `%${filters.q}%`);
  }
  return { where: clauses.join(' AND '), values };
}

type Row = Record<string, unknown> & { total_count: string | number };
const iso = (value: unknown) => (value == null ? null : value instanceof Date ? value.toISOString() : String(value));

export async function listHandoverInbox(organizationId: string, authUserId: string, rawFilters: unknown) {
  const parsed = handoverInboxSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid handover inbox filters.', parsed.error.issues);
  const filters = parsed.data;
  const staffId = await resolveActorStaffId(organizationId, authUserId);
  const { where, values } = buildHandoverInboxWhere(organizationId, staffId, filters);
  values.push(filters.limit, (filters.page - 1) * filters.limit);
  const result = await query<Row>(`
    SELECT ch.id, ch.patient_id, ch.encounter_id, ch.admission_id, ch.department_id, ch.from_staff_id, ch.to_staff_id,
      ch.handover_type, ch.handed_over_at, ch.situation, ch.background, ch.assessment, ch.recommendation,
      ch.pending_items, ch.acknowledged_at,
      p.medical_record_number AS patient_mrn,
      NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
      NULLIF(concat_ws(' ', fs.first_name, fs.last_name), '') AS from_staff_name,
      NULLIF(concat_ws(' ', ts.first_name, ts.last_name), '') AS to_staff_name,
      d.name AS department_name,
      COUNT(*) OVER() AS total_count
    FROM hms.clinical_handovers ch
    JOIN hms.patients p ON p.id = ch.patient_id
    LEFT JOIN hms.staff fs ON fs.id = ch.from_staff_id AND fs.organization_id = p.organization_id
    LEFT JOIN hms.staff ts ON ts.id = ch.to_staff_id AND ts.organization_id = p.organization_id
    LEFT JOIN hms.departments d ON d.id = ch.department_id
    WHERE ${where}
    ORDER BY (ch.acknowledged_at IS NULL) DESC, ch.handed_over_at DESC, ch.id DESC
    LIMIT $${values.length - 1} OFFSET $${values.length}
  `, values);
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  const data = result.rows.map((r) => ({
    id: r.id, patientId: r.patient_id, patientName: r.patient_name, patientMrn: r.patient_mrn,
    encounterId: r.encounter_id, admissionId: r.admission_id, departmentName: r.department_name,
    fromStaffId: r.from_staff_id, fromStaffName: r.from_staff_name, toStaffId: r.to_staff_id, toStaffName: r.to_staff_name,
    handoverType: r.handover_type, handedOverAt: iso(r.handed_over_at),
    situation: r.situation, background: r.background, assessment: r.assessment, recommendation: r.recommendation,
    pendingItems: r.pending_items, acknowledgedAt: iso(r.acknowledged_at),
    isForMe: Boolean(staffId && r.to_staff_id === staffId), isFromMe: Boolean(staffId && r.from_staff_id === staffId),
  }));
  return { data, meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit), staffLinked: Boolean(staffId) } };
}

export async function handoverInboxHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.CLINICAL_HANDOVERS.READ);
    const result = await listHandoverInbox(auth.organizationId, auth.userId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
