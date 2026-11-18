// Incident reporting API.
//   POST /api/v1/incidents                              incidents.create   (any staff role)
//   GET  /api/v1/incidents                              incidents.read -> all; otherwise own reports only
//   GET  /api/v1/incidents/{id}                         same visibility
//   POST /api/v1/incidents/{id}/actions/{action}        per-action permission, scoped to the
//                                                       incident's facility/department
// Every change is row-locked, fails closed on concurrent edits, keeps a history in
// metadata and writes an audit entry in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { checkPermission, requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS, type PermissionCode } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  INCIDENT_RULES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
  availableIncidentActions,
  formatIncidentNumber,
  isIncidentAction,
  planIncidentAction,
  type IncidentAction,
  type IncidentReviews,
} from './incident.workflow';

type Auth = { userId: string; organizationId: string };
type Row = {
  id: string; facility_id: string; patient_id: string | null; encounter_id: string | null; department_id: string | null;
  incident_number: string; incident_type: string; severity: string | null; description: string; occurred_at: Date | string | null;
  reported_at: Date | string; reported_by_user_id: string | null; assigned_to_user_id: string | null; status: string;
  investigation_summary: string | null; corrective_action: string | null; closed_at: Date | string | null; metadata: Record<string, unknown> | null;
  patient_name?: string | null; patient_mrn?: string | null; department_name?: string | null; facility_name?: string | null;
  reporter_name?: string | null; assignee_name?: string | null; total_count?: string | number;
};

const COLUMNS = `i.id, i.facility_id, i.patient_id, i.encounter_id, i.department_id, i.incident_number, i.incident_type, i.severity,
  i.description, i.occurred_at, i.reported_at, i.reported_by_user_id, i.assigned_to_user_id, i.status, i.investigation_summary,
  i.corrective_action, i.closed_at, i.metadata`;
const NAMES = `p.medical_record_number AS patient_mrn, NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
  d.name AS department_name, f.name AS facility_name,
  (SELECT NULLIF(concat_ws(' ', s.first_name, s.last_name), '') FROM hms.staff s WHERE s.user_id = i.reported_by_user_id AND s.organization_id = f.organization_id LIMIT 1) AS reporter_name,
  (SELECT NULLIF(concat_ws(' ', s.first_name, s.last_name), '') FROM hms.staff s WHERE s.user_id = i.assigned_to_user_id AND s.organization_id = f.organization_id LIMIT 1) AS assignee_name`;
const FROM = `FROM hms.incidents i JOIN hms.facilities f ON f.id = i.facility_id
  LEFT JOIN hms.patients p ON p.id = i.patient_id AND p.organization_id = f.organization_id
  LEFT JOIN hms.departments d ON d.id = i.department_id`;

const iso = (value: Date | string | null | undefined) => (value == null ? null : value instanceof Date ? value.toISOString() : value);
const reviewsOf = (row: Row): IncidentReviews => (row.metadata?.reviews ?? {}) as IncidentReviews;

function mapIncident(row: Row, viewerAppUserId: string | null) {
  const reviews = reviewsOf(row);
  return {
    id: row.id, incidentNumber: row.incident_number, incidentType: row.incident_type, severity: row.severity, status: row.status,
    description: row.description, occurredAt: iso(row.occurred_at), reportedAt: iso(row.reported_at), closedAt: iso(row.closed_at),
    facilityId: row.facility_id, facilityName: row.facility_name ?? null, departmentId: row.department_id, departmentName: row.department_name ?? null,
    patientId: row.patient_id, patientName: row.patient_name ?? null, patientMrn: row.patient_mrn ?? null, encounterId: row.encounter_id,
    reporterName: row.reporter_name ?? null, assigneeName: row.assignee_name ?? null,
    isMine: Boolean(viewerAppUserId && row.reported_by_user_id === viewerAppUserId),
    isAssignedToMe: Boolean(viewerAppUserId && row.assigned_to_user_id === viewerAppUserId),
    immediateAction: (row.metadata?.immediateAction as string | undefined) ?? null,
    investigationSummary: row.investigation_summary, correctiveAction: row.corrective_action,
    reviews, history: Array.isArray(row.metadata?.history) ? row.metadata?.history : [],
    availableActions: availableIncidentActions({ status: row.status, reviews }),
  };
}

async function appUserFor(organizationId: string, authUserId: string, client?: PoolClient): Promise<{ appUserId: string; name: string | null } | null> {
  const sql = `SELECT u.id, NULLIF(concat_ws(' ', s.first_name, s.last_name), '') AS name FROM hms.app_users u
    JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 ORDER BY s.updated_at DESC LIMIT 1`;
  const result = client ? await client.query<{ id: string; name: string | null }>(sql, [authUserId, organizationId]) : await query<{ id: string; name: string | null }>(sql, [authUserId, organizationId]);
  return result.rows[0] ? { appUserId: result.rows[0].id, name: result.rows[0].name } : null;
}

// ---- report ------------------------------------------------------------------------------
export const reportIncidentSchema = z.object({
  facilityId: z.uuid(),
  departmentId: z.uuid().nullable().optional(),
  patientId: z.uuid().nullable().optional(),
  encounterId: z.uuid().nullable().optional(),
  incidentType: z.enum(INCIDENT_TYPES),
  severity: z.enum(INCIDENT_SEVERITIES),
  description: z.string().trim().min(10, 'Describe what happened (at least 10 characters).').max(5000),
  occurredAt: z.iso.datetime({ offset: true }).nullable().optional(),
  immediateAction: z.string().trim().max(2000).nullable().optional(),
}).strict();

export async function reportIncident(auth: Auth, body: unknown, now = new Date()) {
  const parsed = reportIncidentSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid incident report.', parsed.error.issues);
  const data = parsed.data;
  if (data.occurredAt && new Date(data.occurredAt) > now) throw new ValidationError('The incident time cannot be in the future.');
  return transaction(async (client) => {
    const facility = await client.query('SELECT 1 FROM hms.facilities WHERE id = $1 AND organization_id = $2', [data.facilityId, auth.organizationId]);
    if (!facility.rowCount) throw new NotFoundError('Facility was not found in this organization.');
    if (data.departmentId) {
      const dept = await client.query('SELECT 1 FROM hms.departments WHERE id = $1 AND facility_id = $2', [data.departmentId, data.facilityId]);
      if (!dept.rowCount) throw new ValidationError('The department does not belong to this facility.');
    }
    if (data.patientId) {
      const patient = await client.query('SELECT 1 FROM hms.patients WHERE id = $1 AND organization_id = $2', [data.patientId, auth.organizationId]);
      if (!patient.rowCount) throw new NotFoundError('Patient was not found in this organization.');
    }
    const reporter = await appUserFor(auth.organizationId, auth.userId, client);
    if (!reporter) throw new ForbiddenError('Your account must be linked to organization staff to report an incident.');
    // One sequence per organization: incidents from all facilities share one list, so numbers must
    // not repeat across facilities (they did: each facility started its own INC-<year>-00001).
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hms-incident-number:${auth.organizationId}`]);
    const year = now.getUTCFullYear();
    const next = await client.query<{ n: string }>(`SELECT COALESCE(MAX(substring(i.incident_number FROM '^INC-[0-9]{4}-([0-9]+)$')::int), 0) + 1 AS n
      FROM hms.incidents i JOIN hms.facilities f ON f.id = i.facility_id
      WHERE f.organization_id = $1 AND i.incident_number LIKE $2`, [auth.organizationId, `INC-${year}-%`]);
    const number = formatIncidentNumber(year, Number(next.rows[0].n));
    const metadata = { immediateAction: data.immediateAction ?? null, reviews: {}, history: [{ action: 'report', at: now.toISOString(), byAuthUserId: auth.userId }] };
    const inserted = await client.query<Row>(`
      INSERT INTO hms.incidents (facility_id, patient_id, encounter_id, department_id, incident_number, incident_type, severity, description,
        occurred_at, reported_at, reported_by_user_id, status, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'reported', $12::jsonb)
      RETURNING id, facility_id, patient_id, encounter_id, department_id, incident_number, incident_type, severity, description, occurred_at,
        reported_at, reported_by_user_id, assigned_to_user_id, status, investigation_summary, corrective_action, closed_at, metadata
    `, [data.facilityId, data.patientId ?? null, data.encounterId ?? null, data.departmentId ?? null, number, data.incidentType, data.severity,
      data.description, data.occurredAt ?? null, now.toISOString(), reporter.appUserId, JSON.stringify(metadata)]);
    const row = inserted.rows[0];
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'incident.report', entityType: 'incidents', entityId: row.id,
      patientId: row.patient_id ?? undefined, encounterId: row.encounter_id ?? undefined,
      newValues: { incidentNumber: number, severity: data.severity, incidentType: data.incidentType, status: 'reported' },
    });
    return mapIncident(row, reporter.appUserId);
  });
}

// ---- list / get --------------------------------------------------------------------------
export const listIncidentsSchema = z.object({
  status: z.enum(['open', ...INCIDENT_STATUSES]).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  serious: z.enum(['true']).optional(),
  awaiting: z.enum(['department_review', 'quality_review']).optional(),
  mine: z.enum(['true']).optional(),
  q: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type ListIncidentFilters = z.infer<typeof listIncidentsSchema>;

/** WHERE clause; `ownOnly` restricts to the viewer's own reports. Exported for unit tests. */
export function buildIncidentWhere(organizationId: string, filters: ListIncidentFilters, viewerAppUserId: string | null, ownOnly: boolean) {
  const values: unknown[] = [organizationId];
  const clauses = ['f.organization_id = $1'];
  const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (ownOnly || filters.mine === 'true') {
    if (!viewerAppUserId) clauses.push('false');
    else add('i.reported_by_user_id = $?', viewerAppUserId);
  }
  if (filters.status === 'open') clauses.push("i.status <> 'closed'");
  else if (filters.status) add('i.status = $?', filters.status);
  if (filters.severity) add('i.severity = $?', filters.severity);
  if (filters.serious === 'true') clauses.push("i.severity IN ('major','critical')");
  if (filters.awaiting === 'department_review') clauses.push("i.status = 'resolved' AND NOT (i.metadata->'reviews' ? 'department')");
  if (filters.awaiting === 'quality_review') clauses.push("i.status = 'resolved' AND NOT (i.metadata->'reviews' ? 'quality')");
  if (filters.q) add('(i.incident_number ILIKE $? OR i.description ILIKE $? OR i.incident_type ILIKE $?)', `%${filters.q}%`);
  return { where: clauses.join(' AND '), values };
}

async function canReadAll(req: NextRequest) {
  return (await checkPermission(req, PERMISSIONS.INCIDENTS.READ)).allowed;
}

export async function listIncidents(auth: Auth, rawFilters: unknown, readAll: boolean) {
  const parsed = listIncidentsSchema.safeParse(rawFilters);
  if (!parsed.success) throw new ValidationError('Invalid incident filters.', parsed.error.issues);
  const filters = parsed.data;
  const viewer = await appUserFor(auth.organizationId, auth.userId);
  const { where, values } = buildIncidentWhere(auth.organizationId, filters, viewer?.appUserId ?? null, !readAll);
  values.push(filters.limit, (filters.page - 1) * filters.limit);
  const result = await query<Row>(`
    SELECT ${COLUMNS}, ${NAMES}, COUNT(*) OVER() AS total_count ${FROM}
    WHERE ${where}
    ORDER BY CASE WHEN i.status = 'closed' THEN 1 ELSE 0 END,
      CASE i.severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 WHEN 'moderate' THEN 2 WHEN 'minor' THEN 3 ELSE 4 END,
      i.reported_at DESC, i.id DESC
    LIMIT $${values.length - 1} OFFSET $${values.length}
  `, values);
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  return {
    data: result.rows.map((row) => mapIncident(row, viewer?.appUserId ?? null)),
    meta: { total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit), scope: readAll ? 'all' : 'own' },
  };
}

export async function getIncident(auth: Auth, id: string, readAll: boolean) {
  if (!z.uuid().safeParse(id).success) throw new ValidationError('Incident id must be a valid identifier.');
  const viewer = await appUserFor(auth.organizationId, auth.userId);
  const result = await query<Row>(`SELECT ${COLUMNS}, ${NAMES} ${FROM} WHERE i.id = $1 AND f.organization_id = $2`, [id, auth.organizationId]);
  const row = result.rows[0];
  if (!row || (!readAll && row.reported_by_user_id !== viewer?.appUserId)) throw new NotFoundError('Incident was not found.');
  return mapIncident(row, viewer?.appUserId ?? null);
}

// ---- actions -----------------------------------------------------------------------------
const actionSchema = z.object({
  assignedToStaffId: z.uuid().nullable().optional(),
  investigationSummary: z.string().trim().max(5000).nullable().optional(),
  correctiveAction: z.string().trim().max(5000).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
}).strict();

export async function actOnIncident(auth: Auth, id: string, action: IncidentAction, body: unknown, now = new Date()) {
  if (!z.uuid().safeParse(id).success) throw new ValidationError('Incident id must be a valid identifier.');
  const parsed = actionSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid incident action.', parsed.error.issues);
  const input = parsed.data;
  return transaction(async (client) => {
    const locked = await client.query<Row>(`SELECT ${COLUMNS} FROM hms.incidents i JOIN hms.facilities f ON f.id = i.facility_id
      WHERE i.id = $1 AND f.organization_id = $2 FOR UPDATE OF i`, [id, auth.organizationId]);
    const current = locked.rows[0];
    if (!current) throw new NotFoundError('Incident was not found.');
    const actor = await appUserFor(auth.organizationId, auth.userId, client);
    if (!actor) throw new ForbiddenError('Your account must be linked to organization staff.');
    const plan = planIncidentAction({ status: current.status, investigationSummary: current.investigation_summary, correctiveAction: current.corrective_action, reviews: reviewsOf(current) },
      action, input, auth.userId, now);
    if (!plan.ok) {
      if (plan.code === 'INVALID_TRANSITION') throw new ConflictError(plan.message);
      if (plan.code === 'SAME_REVIEWER') throw new ConflictError(plan.message);
      throw new ValidationError(plan.message);
    }
    let assignee = current.assigned_to_user_id;
    if (action === 'assign') {
      if (input.assignedToStaffId) {
        const staff = await client.query<{ user_id: string | null }>('SELECT user_id FROM hms.staff WHERE id = $1 AND organization_id = $2', [input.assignedToStaffId, auth.organizationId]);
        if (!staff.rows[0]) throw new NotFoundError('Investigator was not found in this organization.');
        if (!staff.rows[0].user_id) throw new ValidationError('The investigator has no user account and cannot be assigned.');
        assignee = staff.rows[0].user_id;
      } else {
        assignee = actor.appUserId;
      }
    }
    const reviews = { ...plan.reviews };
    for (const key of ['department', 'quality'] as const) {
      if (reviews[key] && reviews[key]!.byAuthUserId === auth.userId && !reviews[key]!.byName) reviews[key] = { ...reviews[key]!, byName: actor.name };
    }
    const history = Array.isArray(current.metadata?.history) ? current.metadata!.history as unknown[] : [];
    const metadata = { ...(current.metadata ?? {}), reviews, history: [...history, { action, at: now.toISOString(), byAuthUserId: auth.userId, ...(input.reason ? { reason: input.reason } : {}), ...(input.notes ? { notes: input.notes } : {}) }] };
    const updated = await client.query<Row>(`
      UPDATE hms.incidents i SET status = $3, assigned_to_user_id = $4,
        investigation_summary = COALESCE($5, i.investigation_summary), corrective_action = COALESCE($6, i.corrective_action),
        closed_at = CASE WHEN $3 = 'closed' THEN $7::timestamptz ELSE i.closed_at END, metadata = $8::jsonb
      WHERE i.id = $1 AND i.status = $2
      RETURNING ${COLUMNS.replaceAll('i.', '')}
    `, [id, current.status, plan.to, assignee, plan.investigationSummary ?? null, plan.correctiveAction ?? null, now.toISOString(), JSON.stringify(metadata)]);
    const row = updated.rows[0];
    if (!row) throw new ConflictError('This incident was changed by someone else. Reload and try again.');
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: `incident.${action}`, entityType: 'incidents', entityId: id,
      patientId: row.patient_id ?? undefined, encounterId: row.encounter_id ?? undefined,
      oldValues: { status: current.status }, newValues: { status: row.status, reviews: Object.keys(reviews) },
      reason: input.reason ?? undefined,
    });
    // Re-read with display names (investigator, reporter, department) for the response.
    const named = await client.query<Row>(`SELECT ${COLUMNS}, ${NAMES} ${FROM} WHERE i.id = $1 AND f.organization_id = $2`, [id, auth.organizationId]);
    return mapIncident(named.rows[0] ?? row, actor.appUserId);
  });
}

// ---- handlers ----------------------------------------------------------------------------
async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function reportIncidentHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.INCIDENTS.CREATE);
    return successResponse(await reportIncident(auth, await readBody(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function listIncidentsHandler(req: NextRequest) {
  try {
    const readAll = await canReadAll(req);
    const auth = readAll ? await requirePermission(req, PERMISSIONS.INCIDENTS.READ) : await requirePermission(req, PERMISSIONS.INCIDENTS.CREATE);
    const result = await listIncidents(auth, Object.fromEntries(req.nextUrl.searchParams.entries()), readAll);
    return successResponse(result.data, 200, result.meta);
  } catch (error) { return errorResponse(error); }
}

export async function getIncidentHandler(req: NextRequest, { incidentId }: { incidentId: string }) {
  try {
    const readAll = await canReadAll(req);
    const auth = readAll ? await requirePermission(req, PERMISSIONS.INCIDENTS.READ) : await requirePermission(req, PERMISSIONS.INCIDENTS.CREATE);
    return successResponse(await getIncident(auth, incidentId, readAll));
  } catch (error) { return errorResponse(error); }
}

export async function incidentActionHandler(req: NextRequest, { incidentId, action }: { incidentId: string; action: string }) {
  try {
    if (!isIncidentAction(action)) throw new NotFoundError(`Unknown incident action '${action}'.`);
    if (!z.uuid().safeParse(incidentId).success) throw new ValidationError('Incident id must be a valid identifier.');
    const base = await requirePermission(req, PERMISSIONS.INCIDENTS.READ);
    const scope = await query<{ facility_id: string; department_id: string | null }>(
      'SELECT i.facility_id, i.department_id FROM hms.incidents i JOIN hms.facilities f ON f.id = i.facility_id WHERE i.id = $1 AND f.organization_id = $2',
      [incidentId, base.organizationId]);
    if (!scope.rows[0]) throw new NotFoundError('Incident was not found.');
    const options = { facilityId: scope.rows[0].facility_id, departmentId: scope.rows[0].department_id };
    let allowed = false;
    for (const permission of INCIDENT_RULES[action].permissions) {
      if ((await checkPermission(req, permission as PermissionCode, options)).allowed) { allowed = true; break; }
    }
    if (!allowed) throw new ForbiddenError(`You do not have permission for "${INCIDENT_RULES[action].label}" on this incident.`);
    return successResponse(await actOnIncident(base, incidentId, action, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
