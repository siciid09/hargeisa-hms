// Staff directory (owner decision 2026-11-18: every signed-in active staff member may look up
// colleagues — name, title, department(s), work phone/email and whether they are on duty now).
//   GET /api/v1/staff-directory?q=&departmentId=&onDuty=true
// Authentication only (getAuthContext already requires active employment in the organization);
// no extra permission. Columns are listed explicitly: national ID, passport, DOB, sex, licence
// and employment details are never selected.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { getAuthContext } from '@/lib/auth';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from '@/lib/staff-access';

/** Fields the directory may expose. Tests assert nothing else is selected from hms.staff. */
export const DIRECTORY_STAFF_COLUMNS = ['id', 'first_name', 'middle_name', 'last_name', 'display_name', 'professional_title', 'phone', 'email'] as const;
/** Shift states that count as "on duty" when now falls inside the scheduled window. */
export const ON_DUTY_WORKFLOW_STATUSES = ['scheduled', 'in_progress'] as const;

export const directorySchema = z.object({
  q: z.string().trim().max(100).optional(),
  departmentId: z.uuid().optional(),
  onDuty: z.enum(['true', 'false']).optional(),
  /** Staff picker (note 84): only people with one of these role codes, e.g. roles=surgeon,obstetrician. */
  roles: z.string().trim().regex(/^[a-z0-9-]+(,[a-z0-9-]+){0,9}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
}).strict();

type Row = { id: string; first_name: string | null; middle_name: string | null; last_name: string | null; display_name: string | null; professional_title: string | null;
  phone: string | null; email: string | null; departments: Array<{ id: string; name: string; jobTitle: string | null; primary: boolean }> | null;
  shift_department: string | null; shift_ends_at: Date | string | null; role_names?: string[] | null };

export function directoryName(row: Pick<Row, 'display_name' | 'first_name' | 'middle_name' | 'last_name'>) {
  return row.display_name?.trim() || [row.first_name, row.middle_name, row.last_name].filter((p) => p?.trim()).join(' ') || 'Unnamed staff member';
}

export async function getStaffDirectory(organizationId: string, raw: unknown) {
  const parsed = directorySchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Invalid directory filters.', parsed.error.issues);
  const { q, departmentId, onDuty, roles, limit } = parsed.data;
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const result = await query<Row>(`
    SELECT ${DIRECTORY_STAFF_COLUMNS.map((c) => `s.${c}`).join(', ')},
      (SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'jobTitle', a.job_title, 'primary', a.is_primary) ORDER BY a.is_primary DESC, d.name)
         FROM hms.staff_department_assignments a JOIN hms.departments d ON d.id = a.department_id
        WHERE a.staff_id = s.id AND a.active AND (a.ends_at IS NULL OR a.ends_at > now())) AS departments,
      duty.department_name AS shift_department, duty.scheduled_end AS shift_ends_at,
      (SELECT jsonb_agg(DISTINCT ro.name) FROM hms.user_roles ur JOIN hms.roles ro ON ro.id = ur.role_id AND ro.active
         WHERE ur.user_id = s.user_id AND ur.active AND (ur.ends_at IS NULL OR ur.ends_at > now())) AS role_names
    FROM hms.staff s
    LEFT JOIN LATERAL (
      SELECT sh.scheduled_end, dd.name AS department_name FROM hms.staff_shifts sh LEFT JOIN hms.departments dd ON dd.id = sh.department_id
       WHERE sh.staff_id = s.id AND sh.workflow_status = ANY($5::text[]) AND now() >= sh.scheduled_start AND now() < sh.scheduled_end
       ORDER BY sh.scheduled_end DESC LIMIT 1
    ) duty ON true
    WHERE s.organization_id = $1 AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
      AND ($2::text IS NULL OR concat_ws(' ', s.display_name, s.first_name, s.middle_name, s.last_name, s.professional_title) ILIKE $2
           OR EXISTS (SELECT 1 FROM hms.staff_department_assignments a2 JOIN hms.departments d2 ON d2.id = a2.department_id WHERE a2.staff_id = s.id AND a2.active AND d2.name ILIKE $2))
      AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM hms.staff_department_assignments a3 WHERE a3.staff_id = s.id AND a3.department_id = $3 AND a3.active AND (a3.ends_at IS NULL OR a3.ends_at > now())))
      AND (NOT $4::boolean OR duty.scheduled_end IS NOT NULL)
      AND ($6::text[] IS NULL OR EXISTS (SELECT 1 FROM hms.user_roles ur6 JOIN hms.roles ro6 ON ro6.id = ur6.role_id AND ro6.active
           WHERE ur6.user_id = s.user_id AND ur6.active AND (ur6.ends_at IS NULL OR ur6.ends_at > now()) AND ro6.code = ANY($6::text[])))
    ORDER BY (duty.scheduled_end IS NOT NULL) DESC, lower(coalesce(nullif(s.display_name, ''), s.first_name, '')), lower(coalesce(s.last_name, ''))
    LIMIT $7`, [organizationId, like, departmentId ?? null, onDuty === 'true', [...ON_DUTY_WORKFLOW_STATUSES], roles ? roles.split(',') : null, limit ?? 500]);
  return result.rows.map((r) => ({
    id: r.id, name: directoryName(r), title: r.professional_title, phone: r.phone, email: r.email, departments: r.departments ?? [], roles: r.role_names ?? [],
    onDuty: r.shift_ends_at != null, onDutyIn: r.shift_department, onDutyUntil: r.shift_ends_at instanceof Date ? r.shift_ends_at.toISOString() : r.shift_ends_at,
  }));
}

export async function staffDirectoryHandler(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    return successResponse(await getStaffDirectory(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries())));
  } catch (error) { return errorResponse(error); }
}
