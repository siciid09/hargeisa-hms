// Organization-wide patient-transfer work queue (GET /api/v1/patient-transfers).
// Transitions stay on PATCH /api/v1/patient-transfers/{id} (existing state machine, bed
// linkage and per-status permissions); this adds the cross-admission view with names.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';

export const TRANSFER_STATUSES = ['requested', 'accepted', 'departed', 'arrived', 'completed', 'cancelled'] as const;
export const OPEN_TRANSFER_STATUSES = ['requested', 'accepted', 'departed', 'arrived'] as const;

export const transferQueueSchema = z.object({
  status: z.enum(['open', ...TRANSFER_STATUSES]).optional(),
  facilityId: z.uuid().optional(),
  toDepartmentId: z.uuid().optional(),
  priority: z.string().trim().max(50).optional(),
  q: z.string().trim().max(255).optional(),
  /** Open one record by id (deep links from other pages). */
  id: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type TransferQueueFilters = z.infer<typeof transferQueueSchema>;

/** WHERE clause for the queue; exported for unit tests. */
export function buildTransferQueueWhere(organizationId: string, filters: TransferQueueFilters) {
  const values: unknown[] = [organizationId];
  const clauses = ['f.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (filters.id) add('pt.id = $?', filters.id);
  if (filters.status === 'open') add('pt.status = ANY($?::text[])', [...OPEN_TRANSFER_STATUSES]);
  else if (filters.status) add('pt.status = $?', filters.status);
  if (filters.facilityId) add('(pt.facility_id = $? OR pt.to_facility_id = $?)', filters.facilityId);
  if (filters.toDepartmentId) add('pt.to_department_id = $?', filters.toDepartmentId);
  if (filters.priority) add('pt.priority = $?', filters.priority);
  if (filters.q) {
    add(`(pt.transfer_number ILIKE $? OR pt.reason ILIKE $? OR p.medical_record_number ILIKE $?
      OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $?)`, `%${filters.q}%`);
  }
  return { where: clauses.join(' AND '), values };
}

type Row = Record<string, unknown> & { total_count: string | number };
const iso = (value: unknown) => (value == null ? null : value instanceof Date ? value.toISOString() : String(value));

export async function listTransferQueue(organizationId: string, rawFilters: unknown) {
  const parsed = transferQueueSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid transfer filters.', parsed.error.issues);
  const filters = parsed.data;
  const { where, values } = buildTransferQueueWhere(organizationId, filters);
  values.push(filters.limit, (filters.page - 1) * filters.limit);
  const result = await query<Row>(`
    SELECT pt.id, pt.transfer_number, pt.transfer_type, pt.priority, pt.status, pt.reason, pt.clinical_summary,
      pt.transport_requirements, pt.patient_id, pt.encounter_id, pt.admission_id, pt.facility_id, pt.to_facility_id,
      pt.requested_at, pt.accepted_at, pt.departed_at, pt.arrived_at, pt.completed_at, pt.cancelled_at,
      pt.cancellation_reason, pt.external_destination_name,
      p.medical_record_number AS patient_mrn,
      NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
      f.name AS from_facility_name, tf.name AS to_facility_name,
      fd.name AS from_department_name, td.name AS to_department_name,
      NULLIF(concat_ws(' · ', fw.name, fb.bed_number), '') AS from_bed_label,
      NULLIF(concat_ws(' · ', tw.name, tb.bed_number), '') AS to_bed_label,
      NULLIF(concat_ws(' ', rs.first_name, rs.last_name), '') AS requested_by_name,
      COUNT(*) OVER() AS total_count
    FROM hms.patient_transfers pt
    JOIN hms.facilities f ON f.id = pt.facility_id
    JOIN hms.patients p ON p.id = pt.patient_id AND p.organization_id = f.organization_id
    LEFT JOIN hms.facilities tf ON tf.id = pt.to_facility_id AND tf.organization_id = f.organization_id
    LEFT JOIN hms.departments fd ON fd.id = pt.from_department_id
    LEFT JOIN hms.departments td ON td.id = pt.to_department_id
    LEFT JOIN hms.beds fb ON fb.id = pt.from_bed_id
    LEFT JOIN hms.wards fw ON fw.id = fb.ward_id
    LEFT JOIN hms.beds tb ON tb.id = pt.to_bed_id
    LEFT JOIN hms.wards tw ON tw.id = tb.ward_id
    LEFT JOIN hms.staff rs ON rs.id = pt.requested_by_staff_id AND rs.organization_id = f.organization_id
    WHERE ${where}
    ORDER BY
      CASE pt.status WHEN 'departed' THEN 0 WHEN 'arrived' THEN 1 WHEN 'accepted' THEN 2 WHEN 'requested' THEN 3 ELSE 4 END,
      CASE WHEN lower(coalesce(pt.priority, '')) IN ('emergency','urgent','stat') THEN 0 ELSE 1 END,
      pt.requested_at DESC, pt.id DESC
    LIMIT $${values.length - 1} OFFSET $${values.length}
  `, values);
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  const data = result.rows.map((r) => ({
    id: r.id, transferNumber: r.transfer_number, transferType: r.transfer_type, priority: r.priority, status: r.status,
    reason: r.reason, clinicalSummary: r.clinical_summary, transportRequirements: r.transport_requirements,
    patientId: r.patient_id, patientName: r.patient_name, patientMrn: r.patient_mrn,
    encounterId: r.encounter_id, admissionId: r.admission_id,
    fromFacilityName: r.from_facility_name, toFacilityName: r.to_facility_name ?? r.from_facility_name,
    fromDepartmentName: r.from_department_name, toDepartmentName: r.to_department_name,
    fromBedLabel: r.from_bed_label, toBedLabel: r.to_bed_label, externalDestinationName: r.external_destination_name,
    requestedByName: r.requested_by_name,
    requestedAt: iso(r.requested_at), acceptedAt: iso(r.accepted_at), departedAt: iso(r.departed_at),
    arrivedAt: iso(r.arrived_at), completedAt: iso(r.completed_at), cancelledAt: iso(r.cancelled_at),
    cancellationReason: r.cancellation_reason,
  }));
  return { data, meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit) } };
}

export async function transferQueueHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.PATIENT_TRANSFERS.READ);
    const result = await listTransferQueue(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
