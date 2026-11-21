// Patient queue board and lifecycle actions.
//   GET  /api/v1/queues/{queueId}/board[?mine=1]              queue_entries.read
//   GET  /api/v1/queues/{queueId}/history?q=                  queue_entries.read
//   GET  /api/v1/queues/{queueId}/staff                       queue_entries.read
//   POST /api/v1/queues/{queueId}/actions/join                queue_entries.create
//   POST /api/v1/queues/{queueId}/actions/call-next           queue_entries.update
//   POST /api/v1/queue-entries/{entryId}/actions/{action}     queue_entries.update
//   POST /api/v1/queue-entries/{entryId}/actions/finish       queue_entries.update (consult outcome)
// Permissions are checked against the queue's own facility/department (read on the server,
// never taken from the request). Every change locks its rows, refuses concurrent changes
// and writes an audit entry in the same transaction.
//
// OPD flow (backlog 2026-11-21 item 1): reception checks a patient in to a clinic queue,
// optionally for a named doctor. A doctor's "My queue" shows patients assigned to them plus
// unassigned patients of that clinic; Call next takes the next of those and assigns them to
// the caller. Finishing the consult records the outcome and places the patient in the
// pharmacy / laboratory / radiology / ward queue in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { patientSearchSql } from '@/lib/search-sql';
import { HOSPITAL_TIME_ZONE } from '@/lib/staff-access';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  CONSULT_OUTCOMES,
  CONSULT_OUTCOME_RULES,
  QUEUE_ENTRY_RULES,
  QUEUE_ORDER_SQL,
  QUEUE_PRIORITIES,
  formatTicket,
  isQueueEntryAction,
  normalizeQueuePriority,
  timestampColumnFor,
  validateConsultOutcomes,
  type QueueEntryAction,
  type QueuePriority,
} from './queue-entry.workflow';

type Auth = { userId: string; organizationId: string };
type QueueScope = { id: string; facility_id: string; department_id: string | null; name: string; active: boolean; service_point: string | null };
type EntryRow = {
  id: string; queue_id: string; patient_id: string; appointment_id: string | null; encounter_id: string | null;
  ticket_number: string | null; priority: string | null; status: string; joined_at: Date | string;
  called_at: Date | string | null; service_started_at: Date | string | null; completed_at: Date | string | null;
  metadata: Record<string, unknown> | null; assigned_staff_id: string | null;
  patient_name?: string | null; patient_mrn?: string | null; assigned_staff_name?: string | null; queue_name?: string | null;
};

const uuid = z.uuid();
const iso = (value: Date | string | null | undefined) => (value == null ? null : value instanceof Date ? value.toISOString() : value);
const ENTRY_COLUMNS = 'qe.id, qe.queue_id, qe.patient_id, qe.appointment_id, qe.encounter_id, qe.ticket_number, qe.priority, qe.status, qe.joined_at, qe.called_at, qe.service_started_at, qe.completed_at, qe.metadata, qe.assigned_staff_id';
const RETURNING = ENTRY_COLUMNS.replace(/qe\./g, '');
const PATIENT_NAME_SQL = "NULLIF(concat_ws(' ', p.first_name, p.middle_name, p.last_name), '')";
const STAFF_NAME_SQL = "NULLIF(coalesce(NULLIF(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)), '')";
/** Start of today in hospital time, as a timestamptz (index-friendly, unlike casting joined_at). */
const TODAY_START_SQL = `(date_trunc('day', now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}') AT TIME ZONE '${HOSPITAL_TIME_ZONE}')`;

function mapEntry(row: EntryRow) {
  const history = Array.isArray(row.metadata?.history) ? row.metadata?.history : [];
  const outcomes = Array.isArray(row.metadata?.outcomes) ? row.metadata?.outcomes as string[] : [];
  return {
    id: row.id, queueId: row.queue_id, queueName: row.queue_name ?? null,
    patientId: row.patient_id, patientName: row.patient_name ?? null, patientMrn: row.patient_mrn ?? null,
    appointmentId: row.appointment_id, encounterId: row.encounter_id, ticketNumber: row.ticket_number,
    priority: normalizeQueuePriority(row.priority), status: row.status,
    assignedStaffId: row.assigned_staff_id ?? null, assignedStaffName: row.assigned_staff_name ?? null,
    joinedAt: iso(row.joined_at), calledAt: iso(row.called_at), serviceStartedAt: iso(row.service_started_at), completedAt: iso(row.completed_at),
    outcomes, fromEntryId: typeof row.metadata?.fromEntryId === 'string' ? row.metadata.fromEntryId : null,
    note: typeof row.metadata?.note === 'string' ? row.metadata.note : null,
    history,
  };
}

async function findQueue(organizationId: string, queueId: string, client?: PoolClient): Promise<QueueScope> {
  if (!uuid.safeParse(queueId).success) throw new ValidationError('Queue id must be a valid identifier.');
  const sql = `SELECT q.id, q.facility_id, q.department_id, q.name, q.active, q.service_point FROM hms.queues q
    JOIN hms.facilities f ON f.id = q.facility_id WHERE q.id = $1 AND f.organization_id = $2${client ? ' FOR SHARE OF q' : ''}`;
  const result = client ? await client.query<QueueScope>(sql, [queueId, organizationId]) : await query<QueueScope>(sql, [queueId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Queue was not found in this organization.');
  return result.rows[0];
}

async function authorizeForQueue(req: NextRequest, permission: Parameters<typeof requirePermission>[1], queueId: string): Promise<{ auth: Auth; queue: QueueScope }> {
  const auth = await requirePermission(req, permission);
  const queue = await findQueue(auth.organizationId, queueId);
  await requirePermission(req, permission, { facilityId: queue.facility_id, departmentId: queue.department_id });
  return { auth, queue };
}

/** The caller's own active staff record (null when the login is not linked to staff). */
async function callerStaffId(auth: Auth, client?: PoolClient): Promise<string | null> {
  const sql = `SELECT s.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1 AND u.status = 'active' AND lower(btrim(s.employment_status)) = 'active'
      AND (s.termination_date IS NULL OR s.termination_date > (now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date)
    ORDER BY s.updated_at DESC, s.id LIMIT 1`;
  const result = client ? await client.query<{ id: string }>(sql, [auth.userId, auth.organizationId]) : await query<{ id: string }>(sql, [auth.userId, auth.organizationId]);
  return result.rows[0]?.id ?? null;
}

function historyEntry(action: string, authUserId: string, at: Date, reason?: string | null) {
  return { action, at: at.toISOString(), byAuthUserId: authUserId, ...(reason ? { reason } : {}) };
}

const ENTRY_SELECT = `SELECT ${ENTRY_COLUMNS}, p.medical_record_number AS patient_mrn, ${PATIENT_NAME_SQL} AS patient_name,
      ${STAFF_NAME_SQL} AS assigned_staff_name, q.name AS queue_name
    FROM hms.queue_entries qe
    JOIN hms.queues q ON q.id = qe.queue_id
    JOIN hms.patients p ON p.id = qe.patient_id
    LEFT JOIN hms.staff s ON s.id = qe.assigned_staff_id`;

async function reloadEntry(client: PoolClient, entryId: string) {
  const result = await client.query<EntryRow>(`${ENTRY_SELECT} WHERE qe.id = $1`, [entryId]);
  return mapEntry(result.rows[0]);
}

// ---- board -------------------------------------------------------------------------------
/** Active entries plus today's closed ones. `mineStaffId` limits it to the doctor's own line:
 *  patients assigned to them, plus unassigned patients anyone working the clinic may call. */
export async function getQueueBoard(organizationId: string, queue: QueueScope, options: { mineStaffId?: string | null } = {}) {
  const values: unknown[] = [queue.id, organizationId];
  let mine = '';
  if (options.mineStaffId !== undefined) {
    values.push(options.mineStaffId);
    mine = `AND (qe.assigned_staff_id = $3::uuid OR (qe.assigned_staff_id IS NULL AND qe.status = 'waiting'))`;
  }
  const result = await query<EntryRow>(`
    ${ENTRY_SELECT}
    WHERE qe.queue_id = $1 AND p.organization_id = $2 ${mine}
      AND (qe.status IN ('waiting','called','in_service') OR qe.joined_at >= ${TODAY_START_SQL})
    ORDER BY CASE qe.status WHEN 'in_service' THEN 0 WHEN 'called' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, ${QUEUE_ORDER_SQL}
    LIMIT 400
  `, values);
  const entries = result.rows.map(mapEntry);
  const count = (status: string) => entries.filter((e) => e.status === status).length;
  const waiting = entries.filter((e) => e.status === 'waiting' && e.joinedAt);
  const oldestWaitingAt = waiting.reduce<string | null>((oldest, e) => (!oldest || (e.joinedAt as string) < oldest ? e.joinedAt : oldest), null);
  return {
    queue: { id: queue.id, name: queue.name, active: queue.active, facilityId: queue.facility_id, departmentId: queue.department_id, servicePoint: queue.service_point },
    counts: { waiting: count('waiting'), called: count('called'), inService: count('in_service'), completedToday: count('completed'), noShowToday: count('no_show') },
    oldestWaitingAt,
    mine: options.mineStaffId !== undefined,
    entries,
  };
}

// ---- history (done patients stay findable) -------------------------------------------------
export async function searchQueueHistory(organizationId: string, queue: QueueScope, term: string) {
  const text = term.trim();
  if (text.length < 2) throw new ValidationError('Type at least 2 characters to search.');
  if (text.length > 100) throw new ValidationError('Search text is too long.');
  const result = await query<EntryRow>(`
    ${ENTRY_SELECT}
    WHERE qe.queue_id = $1 AND p.organization_id = $2
      AND (qe.ticket_number ILIKE $3 OR ${patientSearchSql('p', '$3')})
    ORDER BY qe.joined_at DESC LIMIT 50
  `, [queue.id, organizationId, `%${text}%`]);
  return result.rows.map(mapEntry);
}

// ---- doctors for check-in ----------------------------------------------------------------
/** Active clinical staff (title or licence) who can be picked as the patient's doctor:
 *  staff of the queue's department, or every clinical staff member when it has no department. */
export async function listQueueStaff(organizationId: string, queue: QueueScope) {
  const result = await query<{ id: string; name: string; title: string | null }>(`
    SELECT s.id, ${STAFF_NAME_SQL} AS name, s.professional_title AS title
    FROM hms.staff s
    WHERE s.organization_id = $1 AND lower(btrim(s.employment_status)) = 'active'
      AND (s.termination_date IS NULL OR s.termination_date > (now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date)
      AND (NULLIF(btrim(s.professional_title), '') IS NOT NULL OR NULLIF(btrim(s.license_number), '') IS NOT NULL)
      AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM hms.staff_department_assignments sa
        WHERE sa.staff_id = s.id AND sa.active = true AND sa.department_id = $2::uuid))
    ORDER BY name LIMIT 300
  `, [organizationId, queue.department_id]);
  return result.rows;
}

// ---- join --------------------------------------------------------------------------------
export const joinQueueSchema = z.object({
  patientId: z.uuid(),
  priority: z.enum(QUEUE_PRIORITIES).default('routine'),
  encounterId: z.uuid().nullable().optional(),
  appointmentId: z.uuid().nullable().optional(),
  assignedStaffId: z.uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
}).strict();

/** Inserts a waiting entry with the next daily ticket. Caller holds the transaction. */
async function insertEntry(client: PoolClient, auth: Auth, queue: QueueScope, data: {
  patientId: string; priority: QueuePriority; encounterId?: string | null; appointmentId?: string | null;
  assignedStaffId?: string | null; note?: string | null; fromEntryId?: string | null; historyAction: string;
}, now: Date): Promise<{ entry: EntryRow; alreadyQueued: boolean }> {
  // Serialise joins per queue so ticket numbers and the duplicate check are race-free.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hms-queue-join:${queue.id}`]);
  const already = await client.query<EntryRow>(
    `SELECT ${RETURNING} FROM hms.queue_entries WHERE queue_id = $1 AND patient_id = $2 AND status IN ('waiting','called','in_service') LIMIT 1`,
    [queue.id, data.patientId]);
  if (already.rows[0]) return { entry: already.rows[0], alreadyQueued: true };
  const sequence = await client.query<{ n: string }>(`SELECT count(*) + 1 AS n FROM hms.queue_entries
    WHERE queue_id = $1 AND joined_at >= (date_trunc('day', $2::timestamptz AT TIME ZONE '${HOSPITAL_TIME_ZONE}') AT TIME ZONE '${HOSPITAL_TIME_ZONE}')`,
  [queue.id, now.toISOString()]);
  const ticket = formatTicket(data.priority, Number(sequence.rows[0].n));
  const metadata = {
    history: [historyEntry(data.historyAction, auth.userId, now, data.note ?? null)],
    ...(data.note ? { note: data.note } : {}),
    ...(data.fromEntryId ? { fromEntryId: data.fromEntryId } : {}),
  };
  const inserted = await client.query<EntryRow>(`
    INSERT INTO hms.queue_entries (queue_id, patient_id, appointment_id, encounter_id, ticket_number, priority, status, joined_at, metadata, assigned_staff_id)
    VALUES ($1, $2, $3, $4, $5, $6, 'waiting', $7, $8::jsonb, $9)
    RETURNING ${RETURNING}
  `, [queue.id, data.patientId, data.appointmentId ?? null, data.encounterId ?? null, ticket, data.priority, now.toISOString(),
    JSON.stringify(metadata), data.assignedStaffId ?? null]);
  const entry = inserted.rows[0];
  await writeAuditEvent(client, {
    organizationId: auth.organizationId, authUserId: auth.userId, action: 'queue_entry.join', entityType: 'queue_entries', entityId: entry.id,
    patientId: entry.patient_id, encounterId: entry.encounter_id ?? undefined,
    newValues: { queueId: queue.id, ticketNumber: ticket, priority: data.priority, status: 'waiting', assignedStaffId: data.assignedStaffId ?? null, fromEntryId: data.fromEntryId ?? null },
  });
  return { entry, alreadyQueued: false };
}

export async function joinQueue(auth: Auth, queueId: string, body: unknown, now = new Date()) {
  const parsed = joinQueueSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid queue entry.', parsed.error.issues);
  const data = parsed.data;
  return transaction(async (client) => {
    const queue = await findQueue(auth.organizationId, queueId, client);
    if (!queue.active) throw new ConflictError('This queue is not active.');
    const patient = await client.query('SELECT 1 FROM hms.patients WHERE id = $1 AND organization_id = $2', [data.patientId, auth.organizationId]);
    if (!patient.rowCount) throw new NotFoundError('Patient was not found in this organization.');
    if (data.assignedStaffId) {
      const staff = await client.query(`SELECT 1 FROM hms.staff WHERE id = $1 AND organization_id = $2 AND lower(btrim(employment_status)) = 'active'`,
        [data.assignedStaffId, auth.organizationId]);
      if (!staff.rowCount) throw new NotFoundError('The chosen doctor was not found or is not active.');
    }
    const { entry, alreadyQueued } = await insertEntry(client, auth, queue, { ...data, historyAction: 'join' }, now);
    if (alreadyQueued) throw new ConflictError(`This patient is already in the queue (ticket ${entry.ticket_number ?? 'unknown'}).`);
    return reloadEntry(client, entry.id);
  });
}

// ---- transitions -------------------------------------------------------------------------
async function applyTransition(client: PoolClient, auth: Auth, current: EntryRow, action: QueueEntryAction, reason: string | null, now: Date,
  extra: { metadata?: Record<string, unknown>; assignStaffId?: string | null } = {}) {
  const rule = QUEUE_ENTRY_RULES[action];
  if (!(rule.from as readonly string[]).includes(current.status)) {
    throw new ConflictError(`A queue entry that is '${current.status}' cannot be moved to '${rule.to}'.`);
  }
  if (rule.reasonRequired && !reason) throw new ValidationError(`A reason is required to ${rule.label.toLowerCase()}.`);
  const column = timestampColumnFor(action);
  const history = Array.isArray(current.metadata?.history) ? current.metadata?.history : [];
  const metadata = { ...(current.metadata ?? {}), ...(extra.metadata ?? {}), history: [...history, historyEntry(action, auth.userId, now, reason)] };
  const values: unknown[] = [current.id, current.status, rule.to, JSON.stringify(metadata)];
  let sets = 'status = $3, metadata = $4::jsonb';
  if (column) { values.push(now.toISOString()); sets += `, ${column} = COALESCE(qe.${column}, $${values.length}::timestamptz)`; }
  // Completing straight from "called" still records when service started.
  if (action === 'complete') { values.push(now.toISOString()); sets += `, service_started_at = COALESCE(qe.service_started_at, $${values.length}::timestamptz)`; }
  if (extra.assignStaffId) { values.push(extra.assignStaffId); sets += `, assigned_staff_id = COALESCE(qe.assigned_staff_id, $${values.length}::uuid)`; }
  const updated = await client.query<EntryRow>(`
    UPDATE hms.queue_entries qe SET ${sets}
    WHERE qe.id = $1 AND qe.status = $2
    RETURNING ${ENTRY_COLUMNS}
  `, values);
  const row = updated.rows[0];
  if (!row) throw new ConflictError('This queue entry was changed by someone else. Reload and try again.');
  await writeAuditEvent(client, {
    organizationId: auth.organizationId, authUserId: auth.userId, action: `queue_entry.${action}`, entityType: 'queue_entries', entityId: row.id,
    patientId: row.patient_id, encounterId: row.encounter_id ?? undefined,
    oldValues: { status: current.status }, newValues: { status: row.status, ticketNumber: row.ticket_number, ...(extra.metadata ?? {}) }, reason: reason ?? undefined,
  });
  return row;
}

const callNextBody = z.object({ mine: z.boolean().optional() }).strict();

/** Calls the highest-priority, longest-waiting patient. SKIP LOCKED lets two desks call at once
 *  without calling the same patient. With `mine`, only the caller's own or unassigned patients,
 *  and the called patient is assigned to the caller. */
export async function callNext(auth: Auth, queueId: string, body: unknown = {}, now = new Date()) {
  const parsed = callNextBody.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError('Invalid call-next request.', parsed.error.issues);
  return transaction(async (client) => {
    const queue = await findQueue(auth.organizationId, queueId, client);
    if (!queue.active) throw new ConflictError('This queue is not active.');
    const staffId = await callerStaffId(auth, client);
    if (parsed.data.mine && !staffId) throw new ConflictError('Your login is not linked to an active staff record, so there is no "My queue". Ask an administrator to link it.');
    const next = await client.query<EntryRow>(`
      SELECT ${ENTRY_COLUMNS} FROM hms.queue_entries qe
      WHERE qe.queue_id = $1 AND qe.status = 'waiting'
        ${parsed.data.mine ? 'AND (qe.assigned_staff_id = $2::uuid OR qe.assigned_staff_id IS NULL)' : ''}
      ORDER BY ${parsed.data.mine ? 'CASE WHEN qe.assigned_staff_id IS NULL THEN 1 ELSE 0 END, ' : ''}${QUEUE_ORDER_SQL}
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `, parsed.data.mine ? [queue.id, staffId] : [queue.id]);
    if (!next.rows[0]) throw new NotFoundError(parsed.data.mine ? 'Nobody is waiting for you in this queue.' : 'No patients are waiting in this queue.');
    const row = await applyTransition(client, auth, next.rows[0], 'call', null, now, { assignStaffId: staffId });
    return reloadEntry(client, row.id);
  });
}

const actionBody = z.object({ reason: z.string().trim().max(500).nullable().optional() }).strict();

async function lockEntry(client: PoolClient, organizationId: string, entryId: string) {
  const locked = await client.query<EntryRow & { q_facility_id: string }>(`
    SELECT ${ENTRY_COLUMNS}, q.facility_id AS q_facility_id FROM hms.queue_entries qe
    JOIN hms.queues q ON q.id = qe.queue_id JOIN hms.facilities f ON f.id = q.facility_id
    WHERE qe.id = $1 AND f.organization_id = $2 FOR UPDATE OF qe
  `, [entryId, organizationId]);
  if (!locked.rows[0]) throw new NotFoundError('Queue entry was not found in this organization.');
  return locked.rows[0];
}

export async function actOnQueueEntry(auth: Auth, entryId: string, action: QueueEntryAction, body: unknown, now = new Date()) {
  if (!uuid.safeParse(entryId).success) throw new ValidationError('Queue entry id must be a valid identifier.');
  const parsed = actionBody.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid queue action.', parsed.error.issues);
  return transaction(async (client) => {
    const current = await lockEntry(client, auth.organizationId, entryId);
    const staffId = action === 'call' || action === 'start' ? await callerStaffId(auth, client) : null;
    const row = await applyTransition(client, auth, current, action, parsed.data.reason?.trim() || null, now, { assignStaffId: staffId });
    return reloadEntry(client, row.id);
  });
}

// ---- finish consult with outcome ---------------------------------------------------------
export const finishConsultSchema = z.object({
  outcomes: z.array(z.enum(CONSULT_OUTCOMES)).min(1).max(CONSULT_OUTCOMES.length),
  /** Optional chosen queue per outcome; otherwise the facility's first active queue of that kind. */
  targets: z.record(z.string(), z.uuid()).optional(),
  note: z.string().trim().max(500).nullable().optional(),
}).strict();

export async function finishConsult(auth: Auth, entryId: string, body: unknown, now = new Date()) {
  if (!uuid.safeParse(entryId).success) throw new ValidationError('Queue entry id must be a valid identifier.');
  const parsed = finishConsultSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Choose the outcome of the consultation.', parsed.error.issues);
  const checked = validateConsultOutcomes(parsed.data.outcomes);
  if (!checked.ok) throw new ValidationError(checked.message);
  const note = parsed.data.note?.trim() || null;
  return transaction(async (client) => {
    const current = await lockEntry(client, auth.organizationId, entryId);
    // Resolve every destination queue before changing anything, so a missing queue fails cleanly.
    const destinations: { outcome: string; queue: QueueScope }[] = [];
    for (const outcome of checked.outcomes) {
      const servicePoint = CONSULT_OUTCOME_RULES[outcome].servicePoint;
      if (!servicePoint) continue;
      const chosen = parsed.data.targets?.[outcome];
      const found = await client.query<QueueScope>(`
        SELECT q.id, q.facility_id, q.department_id, q.name, q.active, q.service_point FROM hms.queues q
        JOIN hms.facilities f ON f.id = q.facility_id
        WHERE f.organization_id = $1 AND q.active AND q.service_point = $2
          AND ($3::uuid IS NULL OR q.id = $3::uuid)
        ORDER BY (q.facility_id = $4) DESC, q.name, q.id LIMIT 1 FOR SHARE OF q
      `, [auth.organizationId, servicePoint, chosen ?? null, current.q_facility_id]);
      if (!found.rows[0]) {
        throw new ConflictError(chosen
          ? `The chosen ${servicePoint} queue is not active or is not a ${servicePoint} queue.`
          : `There is no active ${servicePoint} queue yet. An administrator can mark one as "${servicePoint}" on the Queues page.`);
      }
      destinations.push({ outcome, queue: found.rows[0] });
    }
    const staffId = await callerStaffId(auth, client);
    await applyTransition(client, auth, current, 'complete', null, now, {
      metadata: { outcomes: checked.outcomes, ...(note ? { outcomeNote: note } : {}) }, assignStaffId: staffId,
    });
    const sentTo = [];
    for (const { outcome, queue } of destinations) {
      const { entry, alreadyQueued } = await insertEntry(client, auth, queue, {
        patientId: current.patient_id, priority: normalizeQueuePriority(current.priority), encounterId: current.encounter_id,
        appointmentId: current.appointment_id, note, fromEntryId: current.id, historyAction: `referred_from_consult:${outcome}`,
      }, now);
      sentTo.push({ outcome, queueId: queue.id, queueName: queue.name, ticketNumber: entry.ticket_number, entryId: entry.id, alreadyQueued });
    }
    return { entry: await reloadEntry(client, current.id), sentTo };
  });
}

// ---- handlers ----------------------------------------------------------------------------
async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function queueBoardHandler(req: NextRequest, { queueId }: { queueId: string }) {
  try {
    const { auth, queue } = await authorizeForQueue(req, PERMISSIONS.QUEUE_ENTRIES.READ, queueId);
    const mine = req.nextUrl.searchParams.get('mine') === '1';
    return successResponse(await getQueueBoard(auth.organizationId, queue, mine ? { mineStaffId: await callerStaffId(auth) } : {}));
  } catch (error) { return errorResponse(error); }
}

export async function queueHistoryHandler(req: NextRequest, { queueId }: { queueId: string }) {
  try {
    const { auth, queue } = await authorizeForQueue(req, PERMISSIONS.QUEUE_ENTRIES.READ, queueId);
    return successResponse(await searchQueueHistory(auth.organizationId, queue, req.nextUrl.searchParams.get('q') ?? ''));
  } catch (error) { return errorResponse(error); }
}

export async function queueStaffHandler(req: NextRequest, { queueId }: { queueId: string }) {
  try {
    const { auth, queue } = await authorizeForQueue(req, PERMISSIONS.QUEUE_ENTRIES.READ, queueId);
    return successResponse(await listQueueStaff(auth.organizationId, queue));
  } catch (error) { return errorResponse(error); }
}

export async function queueActionHandler(req: NextRequest, { queueId, action }: { queueId: string; action: string }) {
  try {
    if (action === 'join') {
      const { auth } = await authorizeForQueue(req, PERMISSIONS.QUEUE_ENTRIES.CREATE, queueId);
      return successResponse(await joinQueue(auth, queueId, await readBody(req)), 201);
    }
    if (action === 'call-next') {
      const { auth } = await authorizeForQueue(req, PERMISSIONS.QUEUE_ENTRIES.UPDATE, queueId);
      return successResponse(await callNext(auth, queueId, await readBody(req)));
    }
    throw new NotFoundError(`Unknown queue action '${action}'.`);
  } catch (error) { return errorResponse(error); }
}

export async function queueEntryActionHandler(req: NextRequest, { entryId, action }: { entryId: string; action: string }) {
  try {
    if (action !== 'finish' && !isQueueEntryAction(action)) throw new NotFoundError(`Unknown queue entry action '${action}'.`);
    const auth = await requirePermission(req, PERMISSIONS.QUEUE_ENTRIES.UPDATE);
    if (!uuid.safeParse(entryId).success) throw new ValidationError('Queue entry id must be a valid identifier.');
    const scope = await query<{ facility_id: string; department_id: string | null }>(`
      SELECT q.facility_id, q.department_id FROM hms.queue_entries qe JOIN hms.queues q ON q.id = qe.queue_id
      JOIN hms.facilities f ON f.id = q.facility_id WHERE qe.id = $1 AND f.organization_id = $2`, [entryId, auth.organizationId]);
    if (!scope.rows[0]) throw new NotFoundError('Queue entry was not found in this organization.');
    await requirePermission(req, PERMISSIONS.QUEUE_ENTRIES.UPDATE, { facilityId: scope.rows[0].facility_id, departmentId: scope.rows[0].department_id });
    if (action === 'finish') return successResponse(await finishConsult(auth, entryId, await readBody(req)));
    return successResponse(await actOnQueueEntry(auth, entryId, action as QueueEntryAction, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
