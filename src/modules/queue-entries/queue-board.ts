// Patient queue board and lifecycle actions.
//   GET  /api/v1/queues/{queueId}/board                       queue_entries.read
//   POST /api/v1/queues/{queueId}/actions/join                queue_entries.create
//   POST /api/v1/queues/{queueId}/actions/call-next           queue_entries.update
//   POST /api/v1/queue-entries/{entryId}/actions/{action}     queue_entries.update
// Permissions are checked against the queue's own facility/department (read on the server,
// never taken from the request). Every change locks its rows, refuses concurrent changes
// and writes an audit entry in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { HOSPITAL_TIME_ZONE } from '@/lib/staff-access';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  QUEUE_ENTRY_RULES,
  QUEUE_ORDER_SQL,
  QUEUE_PRIORITIES,
  formatTicket,
  isQueueEntryAction,
  normalizeQueuePriority,
  timestampColumnFor,
  type QueueEntryAction,
} from './queue-entry.workflow';

type Auth = { userId: string; organizationId: string };
type QueueScope = { id: string; facility_id: string; department_id: string | null; name: string; active: boolean };
type EntryRow = {
  id: string; queue_id: string; patient_id: string; appointment_id: string | null; encounter_id: string | null;
  ticket_number: string | null; priority: string | null; status: string; joined_at: Date | string;
  called_at: Date | string | null; service_started_at: Date | string | null; completed_at: Date | string | null;
  metadata: Record<string, unknown> | null; patient_name?: string | null; patient_mrn?: string | null;
};

const uuid = z.uuid();
const iso = (value: Date | string | null | undefined) => (value == null ? null : value instanceof Date ? value.toISOString() : value);
const ENTRY_COLUMNS = 'qe.id, qe.queue_id, qe.patient_id, qe.appointment_id, qe.encounter_id, qe.ticket_number, qe.priority, qe.status, qe.joined_at, qe.called_at, qe.service_started_at, qe.completed_at, qe.metadata';

function mapEntry(row: EntryRow) {
  const history = Array.isArray(row.metadata?.history) ? row.metadata?.history : [];
  return {
    id: row.id, queueId: row.queue_id, patientId: row.patient_id, patientName: row.patient_name ?? null, patientMrn: row.patient_mrn ?? null,
    appointmentId: row.appointment_id, encounterId: row.encounter_id, ticketNumber: row.ticket_number,
    priority: normalizeQueuePriority(row.priority), status: row.status,
    joinedAt: iso(row.joined_at), calledAt: iso(row.called_at), serviceStartedAt: iso(row.service_started_at), completedAt: iso(row.completed_at),
    history,
  };
}

async function findQueue(organizationId: string, queueId: string, client?: PoolClient): Promise<QueueScope> {
  if (!uuid.safeParse(queueId).success) throw new ValidationError('Queue id must be a valid identifier.');
  const sql = `SELECT q.id, q.facility_id, q.department_id, q.name, q.active FROM hms.queues q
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

function historyEntry(action: string, authUserId: string, at: Date, reason?: string | null) {
  return { action, at: at.toISOString(), byAuthUserId: authUserId, ...(reason ? { reason } : {}) };
}

// ---- board -------------------------------------------------------------------------------
export async function getQueueBoard(organizationId: string, queue: QueueScope) {
  const result = await query<EntryRow>(`
    SELECT ${ENTRY_COLUMNS}, p.medical_record_number AS patient_mrn,
      NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name
    FROM hms.queue_entries qe
    JOIN hms.patients p ON p.id = qe.patient_id AND p.organization_id = $2
    WHERE qe.queue_id = $1
      AND (qe.status IN ('waiting','called','in_service')
        OR (qe.joined_at AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date = (now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date)
    ORDER BY CASE qe.status WHEN 'in_service' THEN 0 WHEN 'called' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, ${QUEUE_ORDER_SQL}
    LIMIT 300
  `, [queue.id, organizationId]);
  const entries = result.rows.map(mapEntry);
  const count = (status: string) => entries.filter((e) => e.status === status).length;
  return {
    queue: { id: queue.id, name: queue.name, active: queue.active, facilityId: queue.facility_id, departmentId: queue.department_id },
    counts: { waiting: count('waiting'), called: count('called'), inService: count('in_service'), completedToday: count('completed'), noShowToday: count('no_show') },
    entries,
  };
}

// ---- join --------------------------------------------------------------------------------
export const joinQueueSchema = z.object({
  patientId: z.uuid(),
  priority: z.enum(QUEUE_PRIORITIES).default('routine'),
  encounterId: z.uuid().nullable().optional(),
  appointmentId: z.uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
}).strict();

export async function joinQueue(auth: Auth, queueId: string, body: unknown, now = new Date()) {
  const parsed = joinQueueSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid queue entry.', parsed.error.issues);
  const data = parsed.data;
  return transaction(async (client) => {
    const queue = await findQueue(auth.organizationId, queueId, client);
    if (!queue.active) throw new ConflictError('This queue is not active.');
    const patient = await client.query('SELECT 1 FROM hms.patients WHERE id = $1 AND organization_id = $2', [data.patientId, auth.organizationId]);
    if (!patient.rowCount) throw new NotFoundError('Patient was not found in this organization.');
    // Serialise joins per queue so ticket numbers and the duplicate check are race-free.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hms-queue-join:${queue.id}`]);
    const already = await client.query<{ ticket_number: string | null }>(
      "SELECT ticket_number FROM hms.queue_entries WHERE queue_id = $1 AND patient_id = $2 AND status IN ('waiting','called','in_service') LIMIT 1",
      [queue.id, data.patientId]);
    if (already.rows[0]) throw new ConflictError(`This patient is already in the queue (ticket ${already.rows[0].ticket_number ?? 'unknown'}).`);
    const sequence = await client.query<{ n: string }>(`SELECT count(*) + 1 AS n FROM hms.queue_entries
      WHERE queue_id = $1 AND (joined_at AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date = ($2::timestamptz AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date`, [queue.id, now.toISOString()]);
    const ticket = formatTicket(data.priority, Number(sequence.rows[0].n));
    const inserted = await client.query<EntryRow>(`
      INSERT INTO hms.queue_entries (queue_id, patient_id, appointment_id, encounter_id, ticket_number, priority, status, joined_at, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, 'waiting', $7, $8::jsonb)
      RETURNING id, queue_id, patient_id, appointment_id, encounter_id, ticket_number, priority, status, joined_at, called_at, service_started_at, completed_at, metadata
    `, [queue.id, data.patientId, data.appointmentId ?? null, data.encounterId ?? null, ticket, data.priority, now.toISOString(),
      JSON.stringify({ history: [historyEntry('join', auth.userId, now, data.note ?? null)] })]);
    const entry = inserted.rows[0];
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'queue_entry.join', entityType: 'queue_entries', entityId: entry.id,
      patientId: entry.patient_id, encounterId: entry.encounter_id ?? undefined,
      newValues: { queueId: queue.id, ticketNumber: ticket, priority: data.priority, status: 'waiting' },
    });
    return mapEntry(entry);
  });
}

// ---- transitions -------------------------------------------------------------------------
async function applyTransition(client: PoolClient, auth: Auth, current: EntryRow, action: QueueEntryAction, reason: string | null, now: Date) {
  const rule = QUEUE_ENTRY_RULES[action];
  if (!(rule.from as readonly string[]).includes(current.status)) {
    throw new ConflictError(`A queue entry that is '${current.status}' cannot be moved to '${rule.to}'.`);
  }
  if (rule.reasonRequired && !reason) throw new ValidationError(`A reason is required to ${rule.label.toLowerCase()}.`);
  const column = timestampColumnFor(action);
  const history = Array.isArray(current.metadata?.history) ? current.metadata?.history : [];
  const metadata = { ...(current.metadata ?? {}), history: [...history, historyEntry(action, auth.userId, now, reason)] };
  const updated = await client.query<EntryRow>(`
    UPDATE hms.queue_entries qe SET status = $3, metadata = $4::jsonb${column ? `, ${column} = COALESCE(qe.${column}, $5::timestamptz)` : ''}
    WHERE qe.id = $1 AND qe.status = $2
    RETURNING ${ENTRY_COLUMNS}
  `, column ? [current.id, current.status, rule.to, JSON.stringify(metadata), now.toISOString()] : [current.id, current.status, rule.to, JSON.stringify(metadata)]);
  const row = updated.rows[0];
  if (!row) throw new ConflictError('This queue entry was changed by someone else. Reload and try again.');
  await writeAuditEvent(client, {
    organizationId: auth.organizationId, authUserId: auth.userId, action: `queue_entry.${action}`, entityType: 'queue_entries', entityId: row.id,
    patientId: row.patient_id, encounterId: row.encounter_id ?? undefined,
    oldValues: { status: current.status }, newValues: { status: row.status, ticketNumber: row.ticket_number }, reason: reason ?? undefined,
  });
  return mapEntry(row);
}

/** Calls the highest-priority, longest-waiting patient. SKIP LOCKED lets two desks call at once without calling the same patient. */
export async function callNext(auth: Auth, queueId: string, now = new Date()) {
  return transaction(async (client) => {
    const queue = await findQueue(auth.organizationId, queueId, client);
    if (!queue.active) throw new ConflictError('This queue is not active.');
    const next = await client.query<EntryRow>(`
      SELECT ${ENTRY_COLUMNS} FROM hms.queue_entries qe
      WHERE qe.queue_id = $1 AND qe.status = 'waiting'
      ORDER BY ${QUEUE_ORDER_SQL}
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `, [queue.id]);
    if (!next.rows[0]) throw new NotFoundError('No patients are waiting in this queue.');
    return applyTransition(client, auth, next.rows[0], 'call', null, now);
  });
}

const actionBody = z.object({ reason: z.string().trim().max(500).nullable().optional() }).strict();

export async function actOnQueueEntry(auth: Auth, entryId: string, action: QueueEntryAction, body: unknown, now = new Date()) {
  if (!uuid.safeParse(entryId).success) throw new ValidationError('Queue entry id must be a valid identifier.');
  const parsed = actionBody.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid queue action.', parsed.error.issues);
  return transaction(async (client) => {
    const locked = await client.query<EntryRow>(`
      SELECT ${ENTRY_COLUMNS} FROM hms.queue_entries qe
      JOIN hms.queues q ON q.id = qe.queue_id JOIN hms.facilities f ON f.id = q.facility_id
      WHERE qe.id = $1 AND f.organization_id = $2 FOR UPDATE OF qe
    `, [entryId, auth.organizationId]);
    if (!locked.rows[0]) throw new NotFoundError('Queue entry was not found in this organization.');
    return applyTransition(client, auth, locked.rows[0], action, parsed.data.reason?.trim() || null, now);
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
    return successResponse(await getQueueBoard(auth.organizationId, queue));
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
      return successResponse(await callNext(auth, queueId));
    }
    throw new NotFoundError(`Unknown queue action '${action}'.`);
  } catch (error) { return errorResponse(error); }
}

export async function queueEntryActionHandler(req: NextRequest, { entryId, action }: { entryId: string; action: string }) {
  try {
    if (!isQueueEntryAction(action)) throw new NotFoundError(`Unknown queue entry action '${action}'.`);
    const auth = await requirePermission(req, PERMISSIONS.QUEUE_ENTRIES.UPDATE);
    if (!uuid.safeParse(entryId).success) throw new ValidationError('Queue entry id must be a valid identifier.');
    const scope = await query<{ facility_id: string; department_id: string | null }>(`
      SELECT q.facility_id, q.department_id FROM hms.queue_entries qe JOIN hms.queues q ON q.id = qe.queue_id
      JOIN hms.facilities f ON f.id = q.facility_id WHERE qe.id = $1 AND f.organization_id = $2`, [entryId, auth.organizationId]);
    if (!scope.rows[0]) throw new NotFoundError('Queue entry was not found in this organization.');
    await requirePermission(req, PERMISSIONS.QUEUE_ENTRIES.UPDATE, { facilityId: scope.rows[0].facility_id, departmentId: scope.rows[0].department_id });
    return successResponse(await actOnQueueEntry(auth, entryId, action, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
