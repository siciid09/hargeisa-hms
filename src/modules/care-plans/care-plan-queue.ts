// Organization-wide care-plan work queue: one list across patients with review-due
// tracking and goal progress. Lifecycle changes stay in the Nursing care-plan actions
// (POST /api/v1/nursing/care-plans/{id}/actions), which keep revisions and audit.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';

export const CARE_PLAN_STATUSES = ['draft', 'active', 'completed', 'discontinued'] as const;
export const OPEN_CARE_PLAN_STATUSES = ['draft', 'active'] as const;

export const carePlanQueueSchema = z.object({
  status: z.enum(['open', ...CARE_PLAN_STATUSES]).optional(),
  review: z.enum(['overdue', 'due_week', 'none']).optional(),
  ownerStaffId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  q: z.string().trim().max(255).optional(),
  /** Open one record by id (deep links from other pages). */
  id: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type CarePlanQueueFilters = z.infer<typeof carePlanQueueSchema>;

export interface CarePlanQueueItem {
  id: string; patientId: string; patientName: string | null; patientMrn: string | null;
  encounterId: string | null; title: string; description: string | null; status: string; intent: string | null;
  startsAt: string | null; endsAt: string | null; reviewDueAt: string | null; reviewState: 'overdue' | 'due_week' | 'scheduled' | 'none';
  ownerStaffId: string | null; ownerName: string | null; authorName: string | null;
  goalCount: number; openGoalCount: number; createdAt: string; updatedAt: string;
}

type Row = {
  id: string; patient_id: string; patient_name: string | null; patient_mrn: string | null; encounter_id: string | null;
  title: string; description: string | null; status: string; intent: string | null;
  starts_at: Date | string | null; ends_at: Date | string | null; review_due_at: Date | string | null; review_state: CarePlanQueueItem['reviewState'];
  owner_staff_id: string | null; owner_name: string | null; author_name: string | null;
  goal_count: string | number; open_goal_count: string | number; created_at: Date | string; updated_at: Date | string; total_count: string | number;
};

const iso = (value: Date | string | null) => (value == null ? null : value instanceof Date ? value.toISOString() : value);

/** Builds the WHERE clause; exported for unit tests. Review windows are evaluated against now(). */
export function buildCarePlanQueueWhere(organizationId: string, filters: CarePlanQueueFilters) {
  const values: unknown[] = [organizationId];
  const clauses = ['p.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (filters.id) add('cp.id = $?', filters.id);
  if (filters.status === 'open') add('cp.status = ANY($?::text[])', [...OPEN_CARE_PLAN_STATUSES]);
  else if (filters.status) add('cp.status = $?', filters.status);
  if (filters.review === 'overdue') clauses.push("cp.review_due_at < now() AND cp.status IN ('draft','active')");
  if (filters.review === 'due_week') clauses.push("cp.review_due_at >= now() AND cp.review_due_at < now() + interval '7 days' AND cp.status IN ('draft','active')");
  if (filters.review === 'none') clauses.push("cp.review_due_at IS NULL AND cp.status IN ('draft','active')");
  if (filters.ownerStaffId) add('cp.owner_staff_id = $?', filters.ownerStaffId);
  if (filters.patientId) add('cp.patient_id = $?', filters.patientId);
  if (filters.q) {
    add(`(cp.title ILIKE $? OR cp.description ILIKE $? OR p.medical_record_number ILIKE $?
      OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $?)`, `%${filters.q}%`);
  }
  return { where: clauses.join(' AND '), values };
}

export async function listCarePlanQueue(organizationId: string, rawFilters: unknown) {
  const parsed = carePlanQueueSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid care plan filters.', parsed.error.issues);
  const filters = parsed.data;
  const { where, values } = buildCarePlanQueueWhere(organizationId, filters);
  values.push(filters.limit, (filters.page - 1) * filters.limit);
  const result = await query<Row>(`
    SELECT cp.id, cp.patient_id, cp.encounter_id, cp.title, cp.description, cp.status, cp.intent,
      cp.starts_at, cp.ends_at, cp.review_due_at, cp.owner_staff_id, cp.created_at, cp.updated_at,
      p.medical_record_number AS patient_mrn,
      NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
      NULLIF(concat_ws(' ', os.first_name, os.last_name), '') AS owner_name,
      NULLIF(concat_ws(' ', au.first_name, au.last_name), '') AS author_name,
      CASE
        WHEN cp.status NOT IN ('draft','active') OR cp.review_due_at IS NULL THEN 'none'
        WHEN cp.review_due_at < now() THEN 'overdue'
        WHEN cp.review_due_at < now() + interval '7 days' THEN 'due_week'
        ELSE 'scheduled'
      END AS review_state,
      (SELECT count(*) FROM hms.care_plan_goals g WHERE g.care_plan_id = cp.id) AS goal_count,
      (SELECT count(*) FROM hms.care_plan_goals g WHERE g.care_plan_id = cp.id AND g.status = 'active') AS open_goal_count,
      COUNT(*) OVER() AS total_count
    FROM hms.care_plans cp
    JOIN hms.patients p ON p.id = cp.patient_id
    LEFT JOIN hms.staff os ON os.id = cp.owner_staff_id AND os.organization_id = p.organization_id
    LEFT JOIN hms.staff au ON au.id = cp.author_staff_id AND au.organization_id = p.organization_id
    WHERE ${where}
    ORDER BY
      CASE WHEN cp.status IN ('draft','active') AND cp.review_due_at < now() THEN 0 ELSE 1 END,
      cp.review_due_at ASC NULLS LAST, cp.updated_at DESC, cp.id DESC
    LIMIT $${values.length - 1} OFFSET $${values.length}
  `, values);
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  const data: CarePlanQueueItem[] = result.rows.map((row) => ({
    id: row.id, patientId: row.patient_id, patientName: row.patient_name, patientMrn: row.patient_mrn,
    encounterId: row.encounter_id, title: row.title, description: row.description, status: row.status, intent: row.intent,
    startsAt: iso(row.starts_at), endsAt: iso(row.ends_at), reviewDueAt: iso(row.review_due_at), reviewState: row.review_state,
    ownerStaffId: row.owner_staff_id, ownerName: row.owner_name, authorName: row.author_name,
    goalCount: Number(row.goal_count), openGoalCount: Number(row.open_goal_count),
    createdAt: iso(row.created_at) as string, updatedAt: iso(row.updated_at) as string,
  }));
  return { data, meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit) } };
}

export async function carePlanQueueHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.CARE_PLANS.READ);
    const result = await listCarePlanQueue(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
