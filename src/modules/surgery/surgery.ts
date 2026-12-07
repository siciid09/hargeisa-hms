// Surgical pathway API.
//   POST /api/v1/surgery/requests                         surgery_cases.create
//   GET  /api/v1/surgery/board                            surgery.read
//   POST /api/v1/surgery/requests/{id}/schedule           surgery.schedule
//   POST /api/v1/surgery/sessions/{id}/actions/{action}   surgery.checklist | surgery.recovery | surgery.cancel
// Surgical request = hms.service_requests (request_type 'surgery'); schedule and operation =
// hms.operating_theatre_sessions (WHO checklist kept in metadata.whoChecklist); recovery =
// hms.surgery_postop_recoveries. Every change is row-locked, guarded by expected status,
// and audited in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  SESSION_RULES,
  URGENCIES,
  WHO_CHECKLIST,
  availableSessionActions,
  checklistPhaseFor,
  formatRecoveryNumber,
  formatSessionNumber,
  formatSurgeryRequestNumber,
  isSessionAction,
  pickChecklistAnswers,
  validateChecklist,
  type SessionAction,
} from './surgery.workflow';
import { patientSearchSql } from '@/lib/search-sql';

type Auth = { userId: string; organizationId: string };
const uuid = z.uuid();
const iso = (value: unknown) => (value == null ? null : value instanceof Date ? value.toISOString() : String(value));
const staffName = (alias: string, column: string) =>
  `(SELECT NULLIF(concat_ws(' ', ${alias}.first_name, ${alias}.last_name), '') FROM hms.staff ${alias} WHERE ${alias}.id = ${column} AND ${alias}.organization_id = f.organization_id)`;

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}
function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, what: string): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? `Invalid ${what}.`, parsed.error.issues);
  return parsed.data;
}
async function nextNumber(client: PoolClient, lockKey: string, sql: string, values: unknown[]) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
  return Number((await client.query<{ n: string }>(sql, values)).rows[0].n);
}
/** Owner decision 2026-12-01 (note 63): who may be booked for each place in the team. */
const TEAM_ROLES = { surgeon: ['surgeon', 'obstetrician'], anaesthetist: ['anaesthetist'], nurse: ['theatre-nurse', 'nurse'] } as const;
const TEAM_SQL = `FROM hms.staff s JOIN hms.user_roles ur ON ur.user_id = s.user_id AND ur.active AND (ur.starts_at IS NULL OR ur.starts_at <= now()) AND (ur.ends_at IS NULL OR ur.ends_at > now())
  JOIN hms.roles r ON r.id = ur.role_id AND r.active AND r.organization_id = s.organization_id
  WHERE s.organization_id = $1 AND lower(btrim(s.employment_status)) = 'active'`;
async function requireTeamMember(client: PoolClient, organizationId: string, staffId: string | null | undefined, place: keyof typeof TEAM_ROLES, field: string, label: string) {
  if (!staffId) return;
  const result = await client.query(`SELECT 1 ${TEAM_SQL} AND s.id = $2 AND r.code = ANY($3::text[])`, [organizationId, staffId, [...TEAM_ROLES[place]]]);
  if (!result.rowCount) throw new ValidationError(`The ${label} must be an active member of staff with the role ${TEAM_ROLES[place].map((r) => r.replace('-', ' ')).join(' or ')}.`, [{ path: [field], message: `Choose the ${label} from the list.` }]);
}

// ---- request -----------------------------------------------------------------------------
export const surgeryRequestSchema = z.object({
  patientId: z.uuid(),
  encounterId: z.uuid({ message: 'Select the encounter (admission or visit) the operation belongs to.' }),
  facilityId: z.uuid(),
  procedureName: z.string().trim().min(3, 'Enter the planned procedure.').max(255),
  urgency: z.enum(URGENCIES).default('elective'),
  reason: z.string().trim().min(3, 'Enter the indication for surgery.').max(2000),
  performerDepartmentId: z.uuid().nullable().optional(),
  clinicalInformation: z.string().trim().max(4000).nullable().optional(),
}).strict();

export async function requestSurgery(auth: Auth, body: unknown, now = new Date()) {
  const data = parse(surgeryRequestSchema, body, 'surgical request');
  return transaction(async (client) => {
    const facility = await client.query('SELECT 1 FROM hms.facilities WHERE id = $1 AND organization_id = $2', [data.facilityId, auth.organizationId]);
    if (!facility.rowCount) throw new NotFoundError('Facility was not found in this organization.');
    const encounter = await client.query(`SELECT 1 FROM hms.encounters e JOIN hms.patients p ON p.id = e.patient_id
      WHERE e.id = $1 AND e.patient_id = $2 AND p.organization_id = $3`, [data.encounterId, data.patientId, auth.organizationId]);
    if (!encounter.rowCount) throw new ValidationError('The encounter does not belong to this patient in this organization.');
    const requester = await client.query<{ id: string }>(`SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
      WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId]);
    const year = now.getUTCFullYear();
    const n = await nextNumber(client, `hms-surgery-request:${data.facilityId}`,
      `SELECT count(*) + 1 AS n FROM hms.service_requests WHERE facility_id = $1 AND request_number LIKE $2`, [data.facilityId, `SRG-${year}-%`]);
    const inserted = await client.query<{ id: string; request_number: string }>(`
      INSERT INTO hms.service_requests (facility_id, patient_id, encounter_id, request_number, request_type, category, service_name, status, intent,
        priority, requested_by_staff_id, performer_department_id, requested_at, reason, clinical_information, metadata)
      VALUES ($1, $2, $3, $4, 'surgery', 'surgery', $5, 'requested', 'order', $6, $7, $8, $9, $10, $11, '{}'::jsonb)
      RETURNING id, request_number`,
      [data.facilityId, data.patientId, data.encounterId, formatSurgeryRequestNumber(year, n), data.procedureName, data.urgency,
        requester.rows[0]?.id ?? null, data.performerDepartmentId ?? null, now.toISOString(), data.reason, data.clinicalInformation ?? null]);
    const row = inserted.rows[0];
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'surgery.request', entityType: 'service_requests', entityId: row.id,
      patientId: data.patientId, encounterId: data.encounterId, newValues: { requestNumber: row.request_number, procedure: data.procedureName, urgency: data.urgency },
    });
    return { id: row.id, requestNumber: row.request_number, status: 'requested', procedureName: data.procedureName, urgency: data.urgency };
  });
}

// ---- schedule ----------------------------------------------------------------------------
export const scheduleSchema = z.object({
  theatreLocationId: z.uuid(),
  scheduledStartAt: z.iso.datetime({ offset: true }),
  scheduledEndAt: z.iso.datetime({ offset: true }),
  leadSurgeonStaffId: z.uuid({ message: 'Choose the lead surgeon.' }),
  anesthetistStaffId: z.uuid({ message: 'Choose the anaesthetist.' }),
  scrubNurseStaffId: z.uuid().nullable().optional(),
  circulatingNurseStaffId: z.uuid().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
}).strict().refine((v) => v.scheduledEndAt > v.scheduledStartAt, { message: 'The end time must be after the start time.', path: ['scheduledEndAt'] });

export async function scheduleSurgery(auth: Auth, requestId: string, body: unknown, now = new Date()) {
  if (!uuid.safeParse(requestId).success) throw new ValidationError('Request id must be a valid identifier.');
  const data = parse(scheduleSchema, body, 'schedule');
  // Note 109: a theatre time that has already passed cannot be booked (5 minutes allowed for clock differences).
  if (new Date(data.scheduledStartAt).getTime() < now.getTime() - 5 * 60_000) throw new ValidationError('This time has passed. Choose a start time later than now.', [{ path: ['scheduledStartAt'], message: 'This time has passed. Choose a start time later than now.' }]);
  return transaction(async (client) => {
    const locked = await client.query<{ id: string; facility_id: string; patient_id: string; encounter_id: string | null; status: string; service_name: string; priority: string | null; performer_department_id: string | null }>(`
      SELECT sr.id, sr.facility_id, sr.patient_id, sr.encounter_id, sr.status, sr.service_name, sr.priority, sr.performer_department_id
      FROM hms.service_requests sr JOIN hms.facilities f ON f.id = sr.facility_id
      WHERE sr.id = $1 AND sr.request_type = 'surgery' AND f.organization_id = $2 FOR UPDATE OF sr`, [requestId, auth.organizationId]);
    const request = locked.rows[0];
    if (!request) throw new NotFoundError('Surgical request was not found.');
    if (request.status !== 'requested') throw new ConflictError(`A surgical request that is '${request.status}' cannot be scheduled.`);
    if (!request.encounter_id) throw new ValidationError('The surgical request has no encounter; recovery cannot be recorded without one.');
    const theatre = await client.query(`SELECT 1 FROM hms.locations WHERE id = $1 AND facility_id = $2 AND location_type = 'theatre' AND active`, [data.theatreLocationId, request.facility_id]);
    if (!theatre.rowCount) throw new ValidationError('Choose an active operating theatre in the request’s facility.');
    await requireTeamMember(client, auth.organizationId, data.leadSurgeonStaffId, 'surgeon', 'leadSurgeonStaffId', 'lead surgeon');
    await requireTeamMember(client, auth.organizationId, data.anesthetistStaffId, 'anaesthetist', 'anesthetistStaffId', 'anaesthetist');
    await requireTeamMember(client, auth.organizationId, data.scrubNurseStaffId, 'nurse', 'scrubNurseStaffId', 'scrub nurse');
    await requireTeamMember(client, auth.organizationId, data.circulatingNurseStaffId, 'nurse', 'circulatingNurseStaffId', 'circulating nurse');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hms-theatre-booking:${data.theatreLocationId}`]);
    const clash = await client.query<{ session_number: string }>(`SELECT session_number FROM hms.operating_theatre_sessions
      WHERE theatre_location_id = $1 AND status NOT IN ('cancelled','recovered')
        AND tstzrange(scheduled_start_at, scheduled_end_at) && tstzrange($2::timestamptz, $3::timestamptz) LIMIT 1`,
      [data.theatreLocationId, data.scheduledStartAt, data.scheduledEndAt]);
    if (clash.rows[0]) throw new ConflictError(`The theatre is already booked at that time (${clash.rows[0].session_number}).`);
    const year = now.getUTCFullYear();
    const n = await nextNumber(client, 'hms-theatre-session-number', `SELECT count(*) + 1 AS n FROM hms.operating_theatre_sessions WHERE session_number LIKE $1`, [`OT-${year}-%`]);
    const metadata = { whoChecklist: {}, history: [{ action: 'schedule', at: now.toISOString(), byAuthUserId: auth.userId }], notes: data.notes ?? null };
    const inserted = await client.query<{ id: string; session_number: string }>(`
      INSERT INTO hms.operating_theatre_sessions (facility_id, theatre_location_id, surgery_request_id, patient_id, encounter_id, session_number,
        scheduled_start_at, scheduled_end_at, operating_department_id, lead_surgeon_staff_id, anesthetist_staff_id, scrub_nurse_staff_id,
        circulating_nurse_staff_id, procedure_name, planned_procedure, urgency, priority, status, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, $15, $15, 'scheduled', $16::jsonb)
      RETURNING id, session_number`,
      [request.facility_id, data.theatreLocationId, request.id, request.patient_id, request.encounter_id, formatSessionNumber(year, n),
        data.scheduledStartAt, data.scheduledEndAt, request.performer_department_id, data.leadSurgeonStaffId, data.anesthetistStaffId,
        data.scrubNurseStaffId ?? null, data.circulatingNurseStaffId ?? null, request.service_name, request.priority ?? 'elective', JSON.stringify(metadata)]);
    await client.query(`UPDATE hms.service_requests SET status = 'scheduled', scheduled_at = $2 WHERE id = $1 AND status = 'requested'`, [request.id, data.scheduledStartAt]);
    const session = inserted.rows[0];
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'surgery.schedule', entityType: 'operating_theatre_sessions', entityId: session.id,
      patientId: request.patient_id, encounterId: request.encounter_id, newValues: { sessionNumber: session.session_number, requestId: request.id, scheduledStartAt: data.scheduledStartAt },
    });
    return { id: session.id, sessionNumber: session.session_number, status: 'scheduled' };
  });
}

// ---- session actions ---------------------------------------------------------------------
const recoveryStartSchema = z.object({
  airwayStatus: z.string().trim().min(1, 'Record the airway status.').max(255),
  consciousnessLevel: z.string().trim().min(1, 'Record the level of consciousness.').max(255),
  painScore: z.number().min(0).max(10).nullable().optional(),
  vitalSummary: z.string().trim().max(2000).nullable().optional(),
  recoveryLocationId: z.uuid().nullable().optional(),
}).strict();
const recoveryDischargeSchema = z.object({
  dischargeCriteria: z.string().trim().min(3, 'Record that discharge criteria are met (e.g. Aldrete score, pain controlled).').max(2000),
  transferredToLocationId: z.uuid().nullable().optional(),
  transferNotes: z.string().trim().max(2000).nullable().optional(),
}).strict();
const checklistBodySchema = z.object({ answers: z.record(z.string(), z.unknown()) }).strict();
const cancelSchema = z.object({ reason: z.string().trim().min(3, 'Enter the reason for cancelling.').max(1000) }).strict();

type SessionRow = { id: string; facility_id: string; patient_id: string; encounter_id: string | null; surgery_request_id: string | null; status: string;
  procedure_name: string | null; metadata: Record<string, unknown> | null };

export async function actOnSession(auth: Auth, sessionId: string, action: SessionAction, body: unknown, now = new Date()) {
  if (!uuid.safeParse(sessionId).success) throw new ValidationError('Session id must be a valid identifier.');
  const rule = SESSION_RULES[action];
  return transaction(async (client) => {
    const locked = await client.query<SessionRow>(`SELECT ots.id, ots.facility_id, ots.patient_id, ots.encounter_id, ots.surgery_request_id, ots.status, ots.procedure_name, ots.metadata
      FROM hms.operating_theatre_sessions ots JOIN hms.facilities f ON f.id = ots.facility_id
      WHERE ots.id = $1 AND f.organization_id = $2 FOR UPDATE OF ots`, [sessionId, auth.organizationId]);
    const session = locked.rows[0];
    if (!session) throw new NotFoundError('Theatre session was not found.');
    if (!(rule.from as readonly string[]).includes(session.status)) {
      throw new ConflictError(`A theatre session that is '${session.status}' cannot move to '${rule.to}' (${rule.label.toLowerCase()}).`);
    }
    const metadata = { ...(session.metadata ?? {}) } as Record<string, unknown>;
    const checklist = { ...((metadata.whoChecklist as Record<string, unknown>) ?? {}) };
    const sets: string[] = [];
    const values: unknown[] = [sessionId, session.status, rule.to];
    const historyEntry: Record<string, unknown> = { action, at: now.toISOString(), byAuthUserId: auth.userId };
    let recoveryId: string | null = null;

    const phase = checklistPhaseFor(action);
    if (phase) {
      const { answers } = parse(checklistBodySchema, body, 'checklist');
      const problems = validateChecklist(phase, answers);
      if (problems.length) throw new ValidationError(`${WHO_CHECKLIST[phase].title} is incomplete: ${problems[0]}`, problems);
      if (phase === 'sign_in') {
        const consent = await client.query(`SELECT 1 FROM hms.consents WHERE patient_id = $1 AND consent_type = 'surgery' AND status = 'granted'
          AND withdrawn_at IS NULL AND (expires_at IS NULL OR expires_at > $2) LIMIT 1`, [session.patient_id, now.toISOString()]);
        if (!consent.rowCount) throw new ValidationError('Sign in requires a valid surgical consent on the patient record (Consents).');
      }
      checklist[phase] = { answers: pickChecklistAnswers(phase, answers), completedAt: now.toISOString(), completedByAuthUserId: auth.userId };
      metadata.whoChecklist = checklist;
      if (action === 'time_out') { values.push(now.toISOString()); sets.push(`actual_start_at = $${values.length}`); }
      if (action === 'sign_out') {
        values.push(now.toISOString()); sets.push(`actual_end_at = $${values.length}`);
        values.push(String(answers.procedureRecorded ?? '').trim()); sets.push(`procedure_name = $${values.length}`);
      }
    } else if (action === 'start_recovery') {
      const data = parse(recoveryStartSchema, body, 'recovery admission');
      if (!session.encounter_id) throw new ValidationError('The session has no encounter; recovery cannot be recorded.');
      const year = now.getUTCFullYear();
      const n = await nextNumber(client, 'hms-recovery-number', `SELECT count(*) + 1 AS n FROM hms.surgery_postop_recoveries WHERE recovery_number LIKE $1`, [`REC-${year}-%`]);
      const assessor = await client.query<{ id: string }>(`SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId]);
      const recovery = await client.query<{ id: string }>(`INSERT INTO hms.surgery_postop_recoveries (patient_id, encounter_id, surgery_request_id, theatre_session_id, recovery_number,
          recovery_location_id, assessed_by_staff_id, recovery_start_at, airway_status, consciousness_level, pain_score, vital_summary, status, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'in_recovery', '{}'::jsonb) RETURNING id`,
        [session.patient_id, session.encounter_id, session.surgery_request_id, session.id, formatRecoveryNumber(year, n), data.recoveryLocationId ?? null,
          assessor.rows[0]?.id ?? null, now.toISOString(), data.airwayStatus, data.consciousnessLevel, data.painScore ?? null, data.vitalSummary ?? null]);
      recoveryId = recovery.rows[0].id;
      metadata.recoveryId = recoveryId;
    } else if (action === 'discharge_recovery') {
      const data = parse(recoveryDischargeSchema, body, 'recovery discharge');
      const updated = await client.query(`UPDATE hms.surgery_postop_recoveries SET recovery_end_at = $2, discharge_criteria = $3, discharge_status = 'discharged',
          transferred_to_location_id = $4, transferred_at = $2, transfer_notes = $5, status = 'discharged'
        WHERE theatre_session_id = $1 AND status = 'in_recovery'`, [sessionId, now.toISOString(), data.dischargeCriteria, data.transferredToLocationId ?? null, data.transferNotes ?? null]);
      if (!updated.rowCount) throw new ConflictError('No open recovery record was found for this session.');
    } else if (action === 'cancel') {
      const data = parse(cancelSchema, body, 'cancellation');
      values.push(data.reason); sets.push(`cancellation_reason = $${values.length}`);
      historyEntry.reason = data.reason;
    }

    metadata.history = [...(Array.isArray(metadata.history) ? metadata.history : []), historyEntry];
    values.push(JSON.stringify(metadata)); sets.push(`metadata = $${values.length}::jsonb`);
    const updated = await client.query<{ id: string; status: string }>(`UPDATE hms.operating_theatre_sessions SET status = $3, ${sets.join(', ')}
      WHERE id = $1 AND status = $2 RETURNING id, status`, values);
    if (!updated.rows[0]) throw new ConflictError('This theatre session was changed by someone else. Reload and try again.');
    if (rule.requestStatus && session.surgery_request_id) {
      if (rule.requestStatus === 'completed') {
        await client.query(`UPDATE hms.service_requests SET status = 'completed', completed_at = $2 WHERE id = $1`, [session.surgery_request_id, now.toISOString()]);
      } else if (rule.requestStatus === 'cancelled') {
        await client.query(`UPDATE hms.service_requests SET status = 'cancelled', cancelled_at = $2, cancellation_reason = $3 WHERE id = $1`,
          [session.surgery_request_id, now.toISOString(), historyEntry.reason]);
      } else {
        await client.query(`UPDATE hms.service_requests SET status = 'in_progress' WHERE id = $1`, [session.surgery_request_id]);
      }
    }
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: `surgery.${action}`, entityType: 'operating_theatre_sessions', entityId: sessionId,
      patientId: session.patient_id, encounterId: session.encounter_id ?? undefined,
      oldValues: { status: session.status }, newValues: { status: rule.to, ...(recoveryId ? { recoveryId } : {}) },
      reason: typeof historyEntry.reason === 'string' ? historyEntry.reason : undefined,
    });
    return { id: sessionId, status: rule.to, recoveryId, availableActions: availableSessionActions(rule.to) };
  });
}

// ---- board -------------------------------------------------------------------------------
export const boardSchema = z.object({
  view: z.enum(['active', 'requests', 'done', 'cancelled', 'all']).default('active'),
  date: z.iso.date().optional(),
  q: z.string().trim().max(255).optional(),
}).strict();

export async function getSurgeryBoard(organizationId: string, raw: unknown) {
  const filters = parse(boardSchema, raw, 'board filters');
  const search = filters.q ? `%${filters.q}%` : null;
  const requests = filters.view === 'requests' || filters.view === 'all' || filters.view === 'active'
    ? (await query<Record<string, unknown>>(`
      SELECT sr.id, sr.request_number, sr.service_name, sr.priority, sr.status, sr.requested_at, sr.reason, sr.patient_id, sr.encounter_id, sr.facility_id,
        p.medical_record_number AS patient_mrn, NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
        ${staffName('rq', 'sr.requested_by_staff_id')} AS requested_by_name
      FROM hms.service_requests sr JOIN hms.facilities f ON f.id = sr.facility_id
      JOIN hms.patients p ON p.id = sr.patient_id AND p.organization_id = f.organization_id
      WHERE f.organization_id = $1 AND sr.request_type = 'surgery' AND sr.status = 'requested'
        AND ($2::text IS NULL OR sr.service_name ILIKE $2 OR sr.request_number ILIKE $2 OR ${patientSearchSql('p', '$2')})
      ORDER BY CASE sr.priority WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, sr.requested_at
      LIMIT 200`, [organizationId, search])).rows
    : [];
  const statusFilter = filters.view === 'active' ? `ots.status IN ('scheduled','signed_in','in_surgery','signed_out','in_recovery')`
    : filters.view === 'done' ? `ots.status = 'recovered'` : filters.view === 'cancelled' ? `ots.status = 'cancelled'` : filters.view === 'requests' ? 'false' : 'true';
  const sessions = (await query<Record<string, unknown>>(`
    SELECT ots.id, ots.session_number, ots.status, ots.procedure_name, ots.urgency, ots.scheduled_start_at, ots.scheduled_end_at, ots.actual_start_at, ots.actual_end_at,
      ots.cancellation_reason, ots.metadata, ots.patient_id, ots.surgery_request_id,
      p.medical_record_number AS patient_mrn, NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
      l.name AS theatre_name, ${staffName('su', 'ots.lead_surgeon_staff_id')} AS surgeon_name, ${staffName('an', 'ots.anesthetist_staff_id')} AS anaesthetist_name,
      ${staffName('sc', 'ots.scrub_nurse_staff_id')} AS scrub_nurse_name, ${staffName('ci', 'ots.circulating_nurse_staff_id')} AS circulating_nurse_name,
      EXISTS (SELECT 1 FROM hms.consents c WHERE c.patient_id = ots.patient_id AND c.consent_type = 'surgery' AND c.status = 'granted' AND c.withdrawn_at IS NULL
        AND (c.expires_at IS NULL OR c.expires_at > now())) AS has_surgical_consent
    FROM hms.operating_theatre_sessions ots JOIN hms.facilities f ON f.id = ots.facility_id
    JOIN hms.patients p ON p.id = ots.patient_id AND p.organization_id = f.organization_id
    LEFT JOIN hms.locations l ON l.id = ots.theatre_location_id
    WHERE f.organization_id = $1 AND ${statusFilter}
      AND ($2::date IS NULL OR (ots.scheduled_start_at AT TIME ZONE 'Africa/Mogadishu')::date = $2::date)
      AND ($3::text IS NULL OR ots.procedure_name ILIKE $3 OR ots.session_number ILIKE $3 OR ${patientSearchSql('p', '$3')})
    ORDER BY ots.scheduled_start_at NULLS LAST, ots.id
    LIMIT 200`, [organizationId, filters.date ?? null, search])).rows;
  const theatres = (await query<{ id: string; name: string; facility_id: string }>(`SELECT l.id, l.name, l.facility_id FROM hms.locations l
    JOIN hms.facilities f ON f.id = l.facility_id WHERE f.organization_id = $1 AND l.location_type = 'theatre' AND l.active ORDER BY l.name`, [organizationId])).rows;
  const team = (await query<{ id: string; name: string; title: string | null; roles: string[] }>(`SELECT s.id, COALESCE(NULLIF(btrim(s.display_name), ''), NULLIF(concat_ws(' ', s.first_name, s.last_name), '')) AS name,
      s.professional_title AS title, array_agg(DISTINCT r.code) AS roles ${TEAM_SQL} AND r.code = ANY($2::text[]) GROUP BY s.id ORDER BY 2`, [organizationId, Object.values(TEAM_ROLES).flat()])).rows;
  const teamOf = (place: keyof typeof TEAM_ROLES) => team.filter((m) => (m.roles ?? []).some((r) => (TEAM_ROLES[place] as readonly string[]).includes(r))).map((m) => ({ id: m.id, name: m.name, title: m.title }));
  return {
    team: { surgeons: teamOf('surgeon'), anaesthetists: teamOf('anaesthetist'), nurses: teamOf('nurse') },
    theatres: theatres.map((t) => ({ id: t.id, name: t.name, facilityId: t.facility_id })),
    requests: requests.map((r) => ({ id: r.id, requestNumber: r.request_number, procedureName: r.service_name, urgency: r.priority, status: r.status,
      requestedAt: iso(r.requested_at), reason: r.reason, patientId: r.patient_id, patientName: r.patient_name, patientMrn: r.patient_mrn,
      facilityId: r.facility_id, requestedByName: r.requested_by_name, hasEncounter: Boolean(r.encounter_id) })),
    sessions: sessions.map((s) => {
      const checklist = ((s.metadata as Record<string, unknown> | null)?.whoChecklist ?? {}) as Record<string, { completedAt?: string }>;
      return {
        id: s.id, sessionNumber: s.session_number, status: s.status, procedureName: s.procedure_name, urgency: s.urgency,
        scheduledStartAt: iso(s.scheduled_start_at), scheduledEndAt: iso(s.scheduled_end_at), actualStartAt: iso(s.actual_start_at), actualEndAt: iso(s.actual_end_at),
        cancellationReason: s.cancellation_reason, patientId: s.patient_id, patientName: s.patient_name, patientMrn: s.patient_mrn, requestId: s.surgery_request_id,
        theatreName: s.theatre_name, surgeonName: s.surgeon_name, anaesthetistName: s.anaesthetist_name, scrubNurseName: s.scrub_nurse_name,
        circulatingNurseName: s.circulating_nurse_name, hasSurgicalConsent: Boolean(s.has_surgical_consent),
        checklist: { signIn: checklist.sign_in?.completedAt ?? null, timeOut: checklist.time_out?.completedAt ?? null, signOut: checklist.sign_out?.completedAt ?? null },
        availableActions: availableSessionActions(String(s.status)),
      };
    }),
  };
}

// ---- handlers ----------------------------------------------------------------------------
export async function requestSurgeryHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.SURGERY_CASES.CREATE);
    return successResponse(await requestSurgery(auth, await readBody(req)), 201);
  } catch (error) { return errorResponse(error); }
}
export async function surgeryBoardHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.SURGERY.READ);
    return successResponse(await getSurgeryBoard(auth.organizationId, Object.fromEntries(req.nextUrl.searchParams.entries())));
  } catch (error) { return errorResponse(error); }
}
export async function scheduleSurgeryHandler(req: NextRequest, { requestId }: { requestId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.SURGERY.SCHEDULE);
    return successResponse(await scheduleSurgery(auth, requestId, await readBody(req)), 201);
  } catch (error) { return errorResponse(error); }
}
export async function sessionActionHandler(req: NextRequest, { sessionId, action }: { sessionId: string; action: string }) {
  try {
    if (!isSessionAction(action)) throw new NotFoundError(`Unknown theatre session action '${action}'.`);
    const permission = { 'surgery.checklist': PERMISSIONS.SURGERY.CHECKLIST, 'surgery.recovery': PERMISSIONS.SURGERY.RECOVERY, 'surgery.cancel': PERMISSIONS.SURGERY.CANCEL }[SESSION_RULES[action].permission];
    const auth = await requirePermission(req, permission);
    return successResponse(await actOnSession(auth, sessionId, action, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
