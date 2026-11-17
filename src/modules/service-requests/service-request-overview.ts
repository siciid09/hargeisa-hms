// Central, read-only service-request overview (owner decision 2026-11-17: departments keep
// their own work queues; this page only shows everything in one place).
//   GET /api/v1/service-requests/overview     service_requests.read
// Returns summary counts by request type and the filtered request list with names and age.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';

/** Statuses that mean the request is finished; everything else counts as open. */
export const CLOSED_SERVICE_REQUEST_STATUSES = ['completed', 'cancelled', 'revoked', 'entered_in_error', 'entered-in-error'] as const;
export const OVERDUE_HOURS = 24;

/** Where each request type is worked. Requests of other types have no department queue yet. */
export const OWNING_WORKSPACE: Record<string, { label: string; href: string }> = {
  laboratory: { label: 'Laboratory', href: '/laboratory' },
  lab: { label: 'Laboratory', href: '/laboratory' },
  imaging: { label: 'Radiology', href: '/radiology' },
  radiology: { label: 'Radiology', href: '/radiology' },
  procedure: { label: 'Procedures', href: '/procedures' },
  referral: { label: 'Referrals', href: '/referrals' },
};

export const overviewSchema = z.object({
  state: z.enum(['open', 'overdue', 'closed', 'all']).default('open'),
  requestType: z.string().trim().max(100).optional(),
  priority: z.string().trim().max(50).optional(),
  q: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();
export type OverviewFilters = z.infer<typeof overviewSchema>;

const CLOSED_SQL = `lower(sr.status) = ANY(ARRAY[${CLOSED_SERVICE_REQUEST_STATUSES.map((s) => `'${s}'`).join(',')}])`;

/** WHERE clause; exported for unit tests. Tenant scope comes from the request's facility. */
export function buildOverviewWhere(organizationId: string, filters: OverviewFilters) {
  const values: unknown[] = [organizationId];
  const clauses = ['f.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (filters.state === 'open') clauses.push(`NOT ${CLOSED_SQL}`);
  if (filters.state === 'closed') clauses.push(CLOSED_SQL);
  if (filters.state === 'overdue') clauses.push(`NOT ${CLOSED_SQL} AND sr.requested_at < now() - interval '${OVERDUE_HOURS} hours'`);
  if (filters.requestType) add('lower(sr.request_type) = lower($?)', filters.requestType);
  if (filters.priority) add('lower(sr.priority) = lower($?)', filters.priority);
  if (filters.q) {
    add(`(sr.request_number ILIKE $? OR sr.service_name ILIKE $? OR sr.service_code ILIKE $? OR p.medical_record_number ILIKE $?
      OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $?)`, `%${filters.q}%`);
  }
  return { where: clauses.join(' AND '), values };
}

type Row = Record<string, unknown> & { total_count: string | number };
const iso = (value: unknown) => (value == null ? null : value instanceof Date ? value.toISOString() : String(value));

export async function getServiceRequestOverview(organizationId: string, rawFilters: unknown) {
  const parsed = overviewSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid service request filters.', parsed.error.issues);
  const filters = parsed.data;
  const { where, values } = buildOverviewWhere(organizationId, filters);
  const listValues = [...values, filters.limit, (filters.page - 1) * filters.limit];

  const [summary, list] = await Promise.all([
    query<{ request_type: string; open: string; overdue: string; closed_today: string }>(`
      SELECT lower(sr.request_type) AS request_type,
        count(*) FILTER (WHERE NOT ${CLOSED_SQL}) AS open,
        count(*) FILTER (WHERE NOT ${CLOSED_SQL} AND sr.requested_at < now() - interval '${OVERDUE_HOURS} hours') AS overdue,
        count(*) FILTER (WHERE ${CLOSED_SQL} AND coalesce(sr.completed_at, sr.cancelled_at, sr.updated_at) >= date_trunc('day', now())) AS closed_today
      FROM hms.service_requests sr JOIN hms.facilities f ON f.id = sr.facility_id
      WHERE f.organization_id = $1
      GROUP BY 1 ORDER BY 2 DESC, 1
    `, [organizationId]),
    query<Row>(`
      SELECT sr.id, sr.request_number, sr.request_type, sr.category, sr.service_code, sr.service_name, sr.status, sr.priority,
        sr.requested_at, sr.scheduled_at, sr.completed_at, sr.cancelled_at, sr.patient_id,
        p.medical_record_number AS patient_mrn, NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
        rd.name AS requested_department_name, pd.name AS performer_department_name, f.name AS facility_name,
        NULLIF(concat_ws(' ', rs.first_name, rs.last_name), '') AS requested_by_name,
        ${CLOSED_SQL} AS is_closed,
        COUNT(*) OVER() AS total_count
      FROM hms.service_requests sr
      JOIN hms.facilities f ON f.id = sr.facility_id
      JOIN hms.patients p ON p.id = sr.patient_id AND p.organization_id = f.organization_id
      LEFT JOIN hms.departments rd ON rd.id = sr.requested_department_id
      LEFT JOIN hms.departments pd ON pd.id = sr.performer_department_id
      LEFT JOIN hms.staff rs ON rs.id = sr.requested_by_staff_id AND rs.organization_id = f.organization_id
      WHERE ${where}
      ORDER BY CASE lower(coalesce(sr.priority, '')) WHEN 'stat' THEN 0 WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END,
        sr.requested_at ASC, sr.id
      LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
    `, listValues),
  ]);

  const total = list.rows.length ? Number(list.rows[0].total_count) : 0;
  const nowMs = Date.now();
  const data = list.rows.map((r) => {
    const type = String(r.request_type ?? '').toLowerCase();
    const requestedAt = iso(r.requested_at);
    const ageHours = requestedAt ? Math.floor((nowMs - new Date(requestedAt).valueOf()) / 3_600_000) : null;
    return {
      id: r.id, requestNumber: r.request_number, requestType: r.request_type, category: r.category,
      serviceCode: r.service_code, serviceName: r.service_name, status: r.status, priority: r.priority,
      patientId: r.patient_id, patientName: r.patient_name, patientMrn: r.patient_mrn,
      facilityName: r.facility_name, requestedDepartmentName: r.requested_department_name, performerDepartmentName: r.performer_department_name,
      requestedByName: r.requested_by_name, requestedAt, scheduledAt: iso(r.scheduled_at), completedAt: iso(r.completed_at), cancelledAt: iso(r.cancelled_at),
      isClosed: Boolean(r.is_closed), ageHours, overdue: !r.is_closed && ageHours !== null && ageHours >= OVERDUE_HOURS,
      owningWorkspace: OWNING_WORKSPACE[type] ?? null,
    };
  });
  return {
    summary: summary.rows.map((s) => ({ requestType: s.request_type, open: Number(s.open), overdue: Number(s.overdue), closedToday: Number(s.closed_today),
      owningWorkspace: OWNING_WORKSPACE[s.request_type] ?? null })),
    data,
    meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit) },
  };
}

export async function serviceRequestOverviewHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.SERVICE_REQUESTS.READ);
    const result = await getServiceRequestOverview(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse({ summary: result.summary, requests: result.data }, 200, result.meta);
  } catch (error) {
    return errorResponse(error);
  }
}
