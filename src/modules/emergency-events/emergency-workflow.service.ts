import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { TRIAGE_DISPOSITIONS, canTransitionEmergency, dispositionOwner, isAcuityValid, isArrivalModeValid, isConsciousnessLevelValid, isPainScoreValid, isEmergencyState } from './emergency-workflow.rules';

type Actor = { userId: string; organizationId: string };
type ActorRow = { id: string; staff_id: string };
type EventRow = {
  id: string; encounter_id: string; patient_id: string; event_type: string;
  severity: string | null; started_at: string | Date; ended_at: string | Date | null;
  lead_staff_id: string | null; summary: string | null; outcome: string | null;
  metadata: Record<string, unknown>; workflow_status: string; requested_disposition: string | null;
  disposition: string | null; disposition_reason: string | null; closed_at: string | Date | null;
  version: number; cancellation_reason: string | null;
  // list-only context (fix notes 2026-11-24 D9): never show raw IDs to staff
  patient_name?: string | null; medical_record_number?: string | null; sex_at_birth?: string | null; date_of_birth?: string | Date | null;
  identity_status?: string | null; provisional_code?: string | null; encounter_number?: string | null; lead_staff_name?: string | null;
  acuity_level?: number | null; chief_complaint?: string | null;
};
type TriageRow = {
  id: string; patient_id: string; encounter_id: string; emergency_event_id: string | null;
  triage_level: string | null; acuity_level: number | null; chief_complaint: string | null;
  arrival_mode: string | null; arrival_mode_code: string | null; assessed_by_staff_id: string | null;
  assessed_at: string | Date; pain_score: number | string | null; consciousness_level: string | null;
  consciousness_code: string | null; notes: string | null; metadata: Record<string, unknown>;
  assessment_status: string; assessment_type: string; supersedes_assessment_id: string | null;
  revision_sequence: number; version: number; finalized_at: string | Date | null;
  voided_at: string | Date | null; void_reason: string | null; correction_reason: string | null;
};

const eventColumns = `ee.id, ee.encounter_id, ee.patient_id, ee.event_type, ee.severity,
  ee.started_at, ee.ended_at, ee.lead_staff_id, ee.summary, ee.outcome, ee.metadata,
  ee.workflow_status, ee.requested_disposition, ee.disposition, ee.disposition_reason,
  ee.closed_at, ee.version, ee.cancellation_reason`;
const triageColumns = `ta.id, ta.patient_id, ta.encounter_id, ta.emergency_event_id,
  ta.triage_level, ta.acuity_level, ta.chief_complaint, ta.arrival_mode, ta.arrival_mode_code,
  ta.assessed_by_staff_id, ta.assessed_at, ta.pain_score, ta.consciousness_level,
  ta.consciousness_code, ta.notes, ta.metadata, ta.assessment_status, ta.assessment_type,
  ta.supersedes_assessment_id, ta.revision_sequence, ta.version, ta.finalized_at,
  ta.voided_at, ta.void_reason, ta.correction_reason`;


function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function hash(value: unknown) {
  return createHash('sha256').update(stable(value)).digest('hex');
}

function requireKey(key: string | null | undefined) {
  if (!key || key.trim().length < 1 || key.trim().length > 150) {
    throw new ValidationError('A valid Idempotency-Key header is required.');
  }
  return key.trim();
}

function requireVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new ValidationError('expectedVersion must be a positive integer.');
  }
  return Number(value);
}

async function resolveActor(client: PoolClient, actor: Actor): Promise<ActorRow> {
  const result = await client.query<ActorRow>(`
    SELECT u.id, s.id AS staff_id
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2 AND s.employment_status='active'
    WHERE u.auth_user_id=$1 AND u.status='active'
    ORDER BY s.updated_at DESC, s.id
    LIMIT 2
    FOR SHARE OF u,s
  `, [actor.userId, actor.organizationId]);
  if (result.rows.length !== 1) throw new NotFoundError('An active staff identity for this account was not found in this organization.');
  return result.rows[0];
}

async function claimRequest(
  client: PoolClient,
  input: { actor: ActorRow; organizationId: string; encounterId: string; eventId?: string | null; triageId?: string | null; patientId?: string | null; operation: string; key: string; body: unknown },
): Promise<{ id: string; replay: boolean; status?: string; resourceId?: string | null; resourceType?: string | null }> {
  const requestKey = requireKey(input.key);
  const requestHash = hash(input.body);
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.emergency_action_requests
      (organization_id, encounter_id, emergency_event_id, triage_assessment_id, patient_id,
       operation, idempotency_key, request_hash, actor_user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (organization_id,operation,idempotency_key) DO NOTHING
    RETURNING id
  `, [input.organizationId, input.encounterId, input.eventId ?? null, input.triageId ?? null,
      input.patientId ?? null, input.operation, requestKey, requestHash, input.actor.id]);
  if (inserted.rows[0]) return { id: inserted.rows[0].id, replay: false };
  const prior = await client.query<{ id: string; request_hash: string; status: string; result_resource_id: string | null; result_resource_type: string | null }>(`
    SELECT id, request_hash, status, result_resource_id, result_resource_type
    FROM hms.emergency_action_requests
    WHERE organization_id=$1 AND operation=$2 AND idempotency_key=$3
    FOR UPDATE
  `, [input.organizationId, input.operation, requestKey]);
  const row = prior.rows[0];
  if (!row) throw new ConflictError('The idempotent request could not be resolved. Retry with a new key.');
  if (row.request_hash !== requestHash) throw new ConflictError('Idempotency-Key was already used with a different request.');
  if (!['completed', 'pending_owner', 'acknowledged'].includes(row.status)) throw new ConflictError('The original request has not completed.');
  return { id: row.id, replay: true, status: row.status, resourceId: row.result_resource_id, resourceType: row.result_resource_type };
}

async function finishRequest(client: PoolClient, requestId: string, status: 'completed' | 'pending_owner' | 'acknowledged', resourceType: string, resourceId: string) {
  await client.query(`UPDATE hms.emergency_action_requests
    SET status=$2, result_resource_type=$3, result_resource_id=$4,
        completed_at=CASE WHEN $2='pending_owner' THEN NULL ELSE now() END
    WHERE id=$1`, [requestId, status, resourceType, resourceId]);
}

async function getEvent(client: PoolClient, eventId: string, organizationId: string, lock = false): Promise<EventRow> {
  const result = await client.query<EventRow>(`
    SELECT ${eventColumns}
    FROM hms.emergency_events ee
    JOIN hms.encounters e ON e.id=ee.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE ee.id=$1 AND f.organization_id=$2
    ${lock ? 'FOR UPDATE OF ee,e,f' : ''}
  `, [eventId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Emergency episode was not found in this organization.');
  return result.rows[0];
}

async function getTriage(client: PoolClient, assessmentId: string, organizationId: string, lock = false): Promise<TriageRow> {
  const result = await client.query<TriageRow>(`
    SELECT ${triageColumns}
    FROM hms.triage_assessments ta
    JOIN hms.encounters e ON e.id=ta.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE ta.id=$1 AND f.organization_id=$2
    ${lock ? 'FOR UPDATE OF ta,e,f' : ''}
  `, [assessmentId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Triage assessment was not found in this organization.');
  return result.rows[0];
}

function eventDto(row: EventRow) {
  return {
    id: row.id, encounterId: row.encounter_id, patientId: row.patient_id,
    eventType: row.event_type, severity: row.severity, startedAt: row.started_at,
    endedAt: row.ended_at, leadStaffId: row.lead_staff_id, summary: row.summary,
    outcome: row.outcome, workflowStatus: row.workflow_status,
    requestedDisposition: row.requested_disposition, disposition: row.disposition,
    dispositionReason: row.disposition_reason, closedAt: row.closed_at,
    cancellationReason: row.cancellation_reason, version: row.version,
    arrival: arrivalOf(row.metadata),
    ...(row.patient_name !== undefined ? {
      patientName: row.patient_name ?? null, medicalRecordNumber: row.medical_record_number ?? null,
      sexAtBirth: row.sex_at_birth ?? null, ageYears: ageYears(row.date_of_birth ?? null),
      identityStatus: row.identity_status ?? null, provisionalCode: row.provisional_code ?? null,
      encounterNumber: row.encounter_number ?? null, leadStaffName: row.lead_staff_name ?? null,
      acuityLevel: row.acuity_level ?? null, chiefComplaint: row.chief_complaint ?? null,
    } : {}),
  };
}

/** Who brought the patient and who gave the information (stored in emergency_events.metadata.arrival). */
export type EmergencyArrival = { broughtByName?: string | null; broughtByPhone?: string | null; broughtByRelationship?: string | null; informantName?: string | null; informantRelationship?: string | null };
function arrivalOf(metadata: Record<string, unknown> | null | undefined): EmergencyArrival | null {
  const a = metadata && typeof metadata.arrival === 'object' && metadata.arrival ? metadata.arrival as EmergencyArrival : null;
  return a && Object.values(a).some((v) => v) ? a : null;
}
function ageYears(dob: string | Date | null) {
  if (!dob) return null;
  const d = new Date(dob); if (Number.isNaN(d.valueOf())) return null;
  const now = new Date(); let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age -= 1;
  return age >= 0 ? age : null;
}
/** Readable patient, visit, lead clinician and latest triage for the queue (people never read record IDs). */
const eventContextColumns = `
  NULLIF(btrim(coalesce(NULLIF(btrim(p.preferred_name), ''), concat_ws(' ', p.first_name, p.middle_name, p.last_name))), '') AS patient_name,
  p.medical_record_number, p.sex_at_birth, p.date_of_birth, p.identity_status, p.metadata->>'provisionalCode' AS provisional_code,
  e.encounter_number,
  (SELECT NULLIF(coalesce(NULLIF(btrim(ls.display_name), ''), concat_ws(' ', ls.first_name, ls.last_name)), '') FROM hms.staff ls WHERE ls.id = ee.lead_staff_id) AS lead_staff_name,
  (SELECT ta.acuity_level FROM hms.triage_assessments ta WHERE ta.emergency_event_id = ee.id AND ta.assessment_status <> 'voided' ORDER BY ta.revision_sequence DESC NULLS LAST, ta.assessed_at DESC NULLS LAST LIMIT 1) AS acuity_level,
  (SELECT ta.chief_complaint FROM hms.triage_assessments ta WHERE ta.emergency_event_id = ee.id AND ta.assessment_status <> 'voided' ORDER BY ta.revision_sequence DESC NULLS LAST, ta.assessed_at DESC NULLS LAST LIMIT 1) AS chief_complaint`;

function triageDto(row: TriageRow) {
  return {
    id: row.id, patientId: row.patient_id, encounterId: row.encounter_id,
    emergencyEventId: row.emergency_event_id, triageLevel: row.triage_level,
    acuityLevel: row.acuity_level, chiefComplaint: row.chief_complaint,
    arrivalMode: row.arrival_mode, arrivalModeCode: row.arrival_mode_code,
    assessedByStaffId: row.assessed_by_staff_id, assessedAt: row.assessed_at,
    painScore: row.pain_score === null ? null : Number(row.pain_score),
    consciousnessLevel: row.consciousness_level, consciousnessCode: row.consciousness_code,
    notes: row.notes, assessmentStatus: row.assessment_status, assessmentType: row.assessment_type,
    supersedesAssessmentId: row.supersedes_assessment_id, revisionSequence: row.revision_sequence,
    version: row.version, finalizedAt: row.finalized_at, voidedAt: row.voided_at,
    voidReason: row.void_reason, correctionReason: row.correction_reason,
  };
}

function ensureTriageValues(input: Record<string, unknown>, requireAcuity: boolean) {
  if (requireAcuity && !isAcuityValid(input.acuityLevel)) throw new ValidationError('Acuity level from 1 to 5 is required before finalization.');
  if (input.acuityLevel !== undefined && input.acuityLevel !== null && !isAcuityValid(input.acuityLevel)) throw new ValidationError('Acuity level must be an integer from 1 to 5.');
  if (input.painScore !== undefined && !isPainScoreValid(input.painScore)) throw new ValidationError('Pain score must be from 0 to 10.');
  if (input.arrivalModeCode !== undefined && !isArrivalModeValid(input.arrivalModeCode)) throw new ValidationError('Arrival mode is not an approved value.');
  if (input.consciousnessCode !== undefined && !isConsciousnessLevelValid(input.consciousnessCode)) throw new ValidationError('Consciousness level is not an approved value.');
}

function snapshot(row: Partial<TriageRow>) {
  return {
    patientId: row.patient_id, encounterId: row.encounter_id, emergencyEventId: row.emergency_event_id,
    acuityLevel: row.acuity_level, chiefComplaint: row.chief_complaint,
    arrivalModeCode: row.arrival_mode_code, painScore: row.pain_score,
    consciousnessCode: row.consciousness_code, notes: row.notes,
    assessmentStatus: row.assessment_status, assessmentType: row.assessment_type,
    supersedesAssessmentId: row.supersedes_assessment_id,
  };
}

async function addTriageHistory(client: PoolClient, input: {
  row: TriageRow; actor: ActorRow; action: string; old?: unknown; reason?: string | null; requestId?: string | null; idempotencyKey?: string | null;
}) {
  await client.query(`
    INSERT INTO hms.triage_assessment_history
      (triage_assessment_id, emergency_event_id, patient_id, encounter_id, sequence_number,
       action_type, previous_assessment_id, old_snapshot, new_snapshot, reason,
       actor_user_id, actor_staff_id, request_id, idempotency_key)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14)
  `, [input.row.id, input.row.emergency_event_id, input.row.patient_id, input.row.encounter_id,
      input.row.version, input.action, input.row.supersedes_assessment_id,
      input.old === undefined ? null : JSON.stringify(input.old), JSON.stringify(snapshot(input.row)),
      input.reason ?? null, input.actor.id, input.actor.staff_id, input.requestId ?? null, input.idempotencyKey ?? null]);
}

async function scopedEncounter(client: PoolClient, encounterId: string, organizationId: string) {
  const result = await client.query<{ id: string; patient_id: string; organization_id: string }>(`
    SELECT e.id,e.patient_id,f.organization_id
    FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id
    JOIN hms.patients p ON p.id=e.patient_id
    WHERE e.id=$1 AND f.organization_id=$2 AND p.organization_id=f.organization_id
    FOR UPDATE OF e,f,p
  `, [encounterId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Encounter was not found in this organization.');
  return result.rows[0];
}

function requestId(value?: string | null) { return value?.trim().slice(0, 200) || null; }

export async function listEmergencyEvents(actor: Actor, query: URLSearchParams) {
  const page = Math.max(1, Math.min(100000, Number(query.get('page') || 1)));
  const limit = Math.max(1, Math.min(100, Number(query.get('limit') || 20)));
  const status = query.get('workflowStatus');
  if (status && !isEmergencyState(status)) throw new ValidationError('workflowStatus is not an approved Emergency state.');
  const result = await transaction(async (client) => {
    const rows = await client.query<EventRow & { total_count: string }>(`
      SELECT ${eventColumns}, ${eventContextColumns}, count(*) OVER() AS total_count
      FROM hms.emergency_events ee
      JOIN hms.encounters e ON e.id=ee.encounter_id
      JOIN hms.facilities f ON f.id=e.facility_id
      JOIN hms.patients p ON p.id=ee.patient_id
      WHERE f.organization_id=$1
        AND (($2::text IS NULL AND ee.workflow_status NOT IN ('closed','cancelled','legacy_unclassified'))
          OR ($2::text IS NOT NULL AND ee.workflow_status=$2))
      ORDER BY CASE ee.workflow_status WHEN 'awaiting_triage' THEN 0 WHEN 'triaged' THEN 1 WHEN 'awaiting_provider' THEN 2 WHEN 'in_care' THEN 3 WHEN 'observation' THEN 4 WHEN 'disposition_pending' THEN 5 ELSE 6 END, ee.started_at DESC,ee.id DESC
      LIMIT $3 OFFSET $4
    `, [actor.organizationId, status, limit, (page - 1) * limit]);
    return rows;
  });
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  return { data: result.rows.map(eventDto), meta: { total, page, limit, totalPages: total ? Math.ceil(total / limit) : 0 } };
}

export async function listEncounterEvents(actor: Actor, encounterId: string, query: URLSearchParams) {
  const page = Math.max(1, Math.min(100000, Number(query.get('page') || 1)));
  const limit = Math.max(1, Math.min(100, Number(query.get('limit') || 20)));
  const result = await transaction(async (client) => {
    await scopedEncounter(client, encounterId, actor.organizationId);
    return client.query<EventRow & { total_count: string }>(`
      SELECT ${eventColumns},count(*) OVER() AS total_count
      FROM hms.emergency_events ee
      JOIN hms.encounters e ON e.id=ee.encounter_id
      JOIN hms.facilities f ON f.id=e.facility_id
      WHERE ee.encounter_id=$1 AND f.organization_id=$2
      ORDER BY ee.started_at DESC,ee.id DESC LIMIT $3 OFFSET $4
    `, [encounterId, actor.organizationId, limit, (page - 1) * limit]);
  });
  const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
  return { data: result.rows.map(eventDto), meta: { total, page, limit, totalPages: total ? Math.ceil(total / limit) : 0 } };
}

export async function createEmergencyEpisode(actor: Actor, encounterId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const eventType = typeof body.eventType === 'string' ? body.eventType.trim() : 'emergency';
  if (!eventType || eventType.length > 100) throw new ValidationError('eventType must contain 1 to 100 characters.');
  const expectedPatient = typeof body.patientId === 'string' ? body.patientId : undefined;
  return transaction(async (client) => {
    const encounter = await scopedEncounter(client, encounterId, actor.organizationId);
    if (expectedPatient && expectedPatient !== encounter.patient_id) throw new ValidationError('The patientId does not match the encounter in the route.');
    const actorRow = await resolveActor(client, actor);
    const leadStaffId = typeof body.leadStaffId === 'string' ? body.leadStaffId : null;
    if (leadStaffId) {
      const staff = await client.query<{ id: string }>(`SELECT id FROM hms.staff WHERE id=$1 AND organization_id=$2 AND employment_status='active' FOR SHARE`, [leadStaffId, actor.organizationId]);
      if (!staff.rows[0]) throw new NotFoundError('Assigned staff was not found as active staff in this organization.');
    }
    const possibleDuplicates = await client.query<{ id: string }>(`SELECT id FROM hms.emergency_events WHERE encounter_id=$1 AND patient_id=$2 AND workflow_status NOT IN ('closed','cancelled','legacy_unclassified') ORDER BY started_at DESC,id LIMIT 5 FOR UPDATE`, [encounterId, encounter.patient_id]);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId, patientId: encounter.patient_id, operation: 'create_episode', key, body: { encounterId, eventType, leadStaffId, summary: body.summary ?? null } });
    if (command.replay) return { ...(await getEvent(client, command.resourceId!, actor.organizationId).then(eventDto)), replayed: true };
    const inserted = await client.query<EventRow>(`
      INSERT INTO hms.emergency_events AS ee (encounter_id,patient_id,event_type,started_at,lead_staff_id,summary,workflow_status,version,metadata)
      VALUES ($1,$2,$3,now(),$4,$5,'awaiting_triage',1,$6::jsonb) RETURNING ${eventColumns}
    `, [encounterId, encounter.patient_id, eventType, leadStaffId, typeof body.summary === 'string' ? body.summary.trim().slice(0, 5000) || null : null, JSON.stringify(body.arrival ? { arrival: body.arrival } : {})]);
    const row = inserted.rows[0];
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.created', entityType: 'emergency_event', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id, newValues: { workflowStatus: row.workflow_status, version: row.version, leadStaffId, possibleDuplicate: possibleDuplicates.rows.length > 0 }, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', row.id);
    return { ...eventDto(row), possibleDuplicateEventIds: possibleDuplicates.rows.map((candidate) => candidate.id) };
  });
}

export async function getEmergencyEpisode(actor: Actor, eventId: string) {
  return transaction(async (client) => eventDto(await getEvent(client, eventId, actor.organizationId)));
}

export async function patchEmergencyEpisode(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const allowed = ['eventType', 'severity', 'summary', 'arrival'] as const;
  if (!allowed.some((field) => Object.hasOwn(body, field))) throw new ValidationError('No editable episode fields were supplied.');
  if (typeof body.eventType === 'string' && (!body.eventType.trim() || body.eventType.length > 100)) throw new ValidationError('eventType must contain 1 to 100 characters.');
  if (body.severity !== undefined && body.severity !== null && (typeof body.severity !== 'string' || body.severity.length > 255)) throw new ValidationError('severity must be at most 255 characters.');
  if (body.summary !== undefined && body.summary !== null && (typeof body.summary !== 'string' || body.summary.length > 5000)) throw new ValidationError('summary must be at most 5000 characters.');
  return transaction(async (client) => {
    const old = await getEvent(client, eventId, actor.organizationId, true);
    if (old.workflow_status === 'closed' || old.workflow_status === 'cancelled') throw new ConflictError('Closed or cancelled Emergency episodes cannot be edited.');
    if (old.version !== version) throw new ConflictError('Emergency episode changed; reload before editing.');
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId, patientId: old.patient_id, operation: 'transition', key, body: { eventId, expectedVersion: version, patch: Object.fromEntries(allowed.filter((f) => Object.hasOwn(body, f)).map((f) => [f, body[f]])) } });
    if (command.replay) return { ...eventDto(await getEvent(client, command.resourceId!, actor.organizationId)), replayed: true };
    const updated = await client.query<EventRow>(`
      UPDATE hms.emergency_events ee SET
        event_type=CASE WHEN $3::boolean THEN $4 ELSE ee.event_type END,
        severity=CASE WHEN $5::boolean THEN $6 ELSE ee.severity END,
        summary=CASE WHEN $7::boolean THEN $8 ELSE ee.summary END,
        metadata=CASE WHEN $9::boolean THEN coalesce(ee.metadata,'{}'::jsonb) || jsonb_build_object('arrival', $10::jsonb) ELSE ee.metadata END,
        version=ee.version+1
      WHERE ee.id=$1 AND ee.version=$2 RETURNING ${eventColumns}
    `, [eventId, version, Object.hasOwn(body, 'eventType'), body.eventType ?? null, Object.hasOwn(body, 'severity'), body.severity ?? null, Object.hasOwn(body, 'summary'), body.summary ?? null, Object.hasOwn(body, 'arrival'), JSON.stringify(body.arrival ?? {})]);
    const row = updated.rows[0];
    if (!row) throw new ConflictError('Emergency episode changed; reload before editing.');
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.updated', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { version, eventType: old.event_type, severity: old.severity, summary: old.summary, arrival: arrivalOf(old.metadata) }, newValues: { version: row.version, eventType: row.event_type, severity: row.severity, summary: row.summary, arrival: arrivalOf(row.metadata) }, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function transitionEmergencyEpisode(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const target = body.targetState;
  if (typeof target !== 'string' || !isEmergencyState(target)) throw new ValidationError('targetState is not an approved Emergency state.');
  if (target === 'disposition_pending' || target === 'cancelled' || target === 'closed') throw new ValidationError('Use the disposition or cancellation action for terminal workflow commands.');
  return transaction(async (client) => {
    const old = await getEvent(client, eventId, actor.organizationId, true);
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId, patientId: old.patient_id, operation: 'transition', key, body: { eventId, targetState: target, expectedVersion: version, reason: body.reason ?? null } });
    if (command.replay) return { ...eventDto(await getEvent(client, command.resourceId!, actor.organizationId)), replayed: true };
    if (old.version !== version) throw new ConflictError('Emergency episode changed; reload before transitioning.');
    if (!canTransitionEmergency(old.workflow_status, target)) throw new ConflictError(`Transition ${old.workflow_status} to ${target} is not allowed.`);
    if (target === 'triaged' && !(await client.query(`SELECT 1 FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status='finalized'`, [eventId])).rowCount) throw new ConflictError('Finalize an initial triage assessment before moving the episode to triaged.');
    if (target === 'awaiting_provider' && !(await client.query(`SELECT 1 FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status='finalized'`, [eventId])).rowCount) throw new ConflictError('A finalized triage assessment is required before provider queueing.');
    if (old.workflow_status === 'disposition_pending') {
      await client.query(`UPDATE hms.emergency_action_requests SET status='failed',completed_at=now() WHERE emergency_event_id=$1 AND operation='disposition' AND status='pending_owner'`, [eventId]);
    }
    const result = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status=$3,requested_disposition=NULL,disposition_reason=NULL,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, version, target]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Emergency episode changed; reload before transitioning.');
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.transitioned', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.workflow_status, version }, newValues: { status: row.workflow_status, version: row.version }, reason: typeof body.reason === 'string' ? body.reason.trim() : undefined, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function assignEmergencyLead(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const staffId = body.leadStaffId;
  if (staffId !== null && (typeof staffId !== 'string' || !/^[0-9a-f-]{36}$/i.test(staffId))) throw new ValidationError('leadStaffId must be an eligible staff UUID or null.');
  return transaction(async (client) => {
    const old = await getEvent(client, eventId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Emergency episode changed; reload before assigning staff.');
    if (['closed', 'cancelled'].includes(old.workflow_status)) throw new ConflictError('Terminal Emergency episodes cannot be reassigned.');
    const actorRow = await resolveActor(client, actor);
    if (staffId) {
      const eligible = await client.query(`SELECT 1 FROM hms.staff WHERE id=$1 AND organization_id=$2 AND employment_status='active' FOR SHARE`, [staffId, actor.organizationId]);
      if (!eligible.rowCount) throw new NotFoundError('Assigned staff was not found as active staff in this organization.');
    }
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId, patientId: old.patient_id, operation: 'assignment', key, body: { eventId, leadStaffId: staffId, expectedVersion: version } });
    if (command.replay) return { ...eventDto(await getEvent(client, command.resourceId!, actor.organizationId)), replayed: true };
    const result = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET lead_staff_id=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, version, staffId]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Emergency episode changed; reload before assigning staff.');
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.assigned', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { leadStaffId: old.lead_staff_id, version }, newValues: { leadStaffId: row.lead_staff_id, version: row.version }, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function cancelEmergencyEpisode(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 2000) throw new ValidationError('A cancellation reason from 1 to 2000 characters is required.');
  return transaction(async (client) => {
    const old = await getEvent(client, eventId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Emergency episode changed; reload before cancelling.');
    if (old.workflow_status !== 'awaiting_triage') throw new ConflictError('An episode can only be cancelled before triage or care begins.');
    if ((await client.query(`SELECT 1 FROM hms.triage_assessments WHERE emergency_event_id=$1 LIMIT 1`, [eventId])).rowCount) throw new ConflictError('An episode with a triage record cannot be cancelled; use a clinical disposition.');
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId, patientId: old.patient_id, operation: 'cancel', key, body: { eventId, reason, expectedVersion: version } });
    if (command.replay) return { ...eventDto(await getEvent(client, command.resourceId!, actor.organizationId)), replayed: true };
    const result = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status='cancelled',cancellation_reason=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, version, reason]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Emergency episode changed; reload before cancelling.');
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.cancelled', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.workflow_status, version }, newValues: { status: row.workflow_status, version: row.version }, reason, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function requestDisposition(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const disposition = body.disposition;
  if (typeof disposition !== 'string' || !(TRIAGE_DISPOSITIONS as readonly string[]).includes(disposition)) throw new ValidationError('disposition is not an approved outcome.');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (['LWBS', 'LAMA'].includes(disposition) && !reason) throw new ValidationError(`${disposition} requires a retained reason.`);
  return transaction(async (client) => {
    const old = await getEvent(client, eventId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Emergency episode changed; reload before requesting disposition.');
    if (!['awaiting_triage','triaged','awaiting_provider','in_care','observation'].includes(old.workflow_status)) throw new ConflictError('This episode cannot enter disposition from its current state.');
    const actorRow = await resolveActor(client, actor);
    if (disposition === 'LWBS') {
      if ((await client.query(`SELECT 1 FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status='finalized'`, [eventId])).rowCount) throw new ConflictError('LWBS is not available after finalized triage.');
    }
    if (disposition === 'LAMA' && !(await client.query(`SELECT 1 FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status='finalized'`, [eventId])).rowCount) throw new ConflictError('LAMA requires a finalized triage assessment.');
    if (disposition === 'deceased' && !(await client.query(`SELECT 1 FROM hms.patients WHERE id=$1 AND deceased=true AND deceased_at IS NOT NULL`, [old.patient_id])).rowCount) throw new ConflictError('The patient record must already contain the verified death record before Emergency closure.');
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId, patientId: old.patient_id, operation: 'disposition', key, body: { eventId, disposition, reason, expectedVersion: version } });
    if (command.replay) return { ...eventDto(await getEvent(client, command.resourceId!, actor.organizationId)), replayed: true };
    const ownerDomain = dispositionOwner(disposition);
    if (ownerDomain) {
      const pending = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status='disposition_pending',requested_disposition=$3,disposition_reason=$4,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, version, disposition, reason || null]);
      const row = pending.rows[0];
      if (!row) throw new ConflictError('Emergency episode changed; reload before requesting disposition.');
      await client.query(`UPDATE hms.emergency_action_requests SET destination_domain=$2,status='pending_owner' WHERE id=$1`, [command.id, ownerDomain]);
      await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_disposition.requested', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.workflow_status, version }, newValues: { status: row.workflow_status, requestedDisposition: disposition, requestStatus: 'pending_owner', version: row.version }, reason: reason || undefined, requestId: requestId(reqId) ?? command.id });
      await finishRequest(client, command.id, 'pending_owner', 'emergency_event', eventId);
      return eventDto(row);
    }
    const staged = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status='disposition_pending',requested_disposition=$3,disposition_reason=$4,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, version, disposition, reason || null]);
    const stagedRow = staged.rows[0];
    if (!stagedRow) throw new ConflictError('Emergency episode changed; reload before requesting disposition.');
    const closed = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status='closed',requested_disposition=NULL,disposition=$2,closed_at=now(),ended_at=coalesce(ended_at,now()),version=version+1 WHERE id=$1 RETURNING ${eventColumns}`, [eventId, disposition]);
    const row = closed.rows[0];
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_disposition.closed', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.workflow_status, version }, newValues: { status: row.workflow_status, disposition, version: row.version }, reason: reason || undefined, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function acknowledgeDisposition(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const resourceId = typeof body.resourceId === 'string' ? body.resourceId : '';
  if (!/^[0-9a-f-]{36}$/i.test(resourceId)) throw new ValidationError('A valid owner-domain resourceId is required.');
  return transaction(async (client) => {
    const event = await getEvent(client, eventId, actor.organizationId, true);
    const actorRow = await resolveActor(client, actor);
    const acknowledgementCommand = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: event.encounter_id, eventId, patientId: event.patient_id, operation: 'transition', key, body: { eventId, dispositionAcknowledgement: resourceId } });
    if (acknowledgementCommand.replay) {
      const ownerDomain = dispositionOwner(event.disposition ?? '');
      const acknowledged = await client.query<{ destination_domain: string | null }>(`
        SELECT destination_domain
        FROM hms.emergency_action_requests
        WHERE organization_id=$1 AND encounter_id=$2 AND emergency_event_id=$3
          AND patient_id=$4 AND operation='disposition' AND status='acknowledged'
          AND destination_resource_id=$5
        ORDER BY created_at DESC LIMIT 1
      `, [actor.organizationId, event.encounter_id, eventId, event.patient_id, resourceId]);
      if (acknowledgementCommand.status !== 'completed'
        || acknowledgementCommand.resourceType !== 'emergency_event'
        || acknowledgementCommand.resourceId !== eventId
        || event.workflow_status !== 'closed'
        || !ownerDomain
        || acknowledged.rows[0]?.destination_domain !== ownerDomain) {
        throw new ConflictError('The completed acknowledgement does not match this event and owner-domain resource.');
      }
      return { ...eventDto(await getEvent(client, eventId, actor.organizationId)), replayed: true };
    }
    if (event.workflow_status !== 'disposition_pending' || !event.requested_disposition) throw new ConflictError('No owner-domain disposition is pending for this episode.');
    const action = await client.query<{ id: string; destination_domain: string | null; idempotency_key: string }>(`
      SELECT id,destination_domain,idempotency_key FROM hms.emergency_action_requests
      WHERE emergency_event_id=$1 AND operation='disposition' AND status='pending_owner'
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE
    `, [eventId]);
    const request = action.rows[0];
    if (!request || !request.destination_domain) throw new ConflictError('The owner-domain request is missing or no longer pending.');
    let table: string;
    if (request.destination_domain === 'admissions' && event.requested_disposition === 'admitted') table = 'admissions';
    else if (request.destination_domain === 'transfers' && event.requested_disposition === 'transferred') table = 'patient_transfers';
    else if (request.destination_domain === 'discharges' && event.requested_disposition === 'discharged') table = 'discharges';
    else throw new ConflictError('Owner-domain destination does not match the requested disposition.');
    const owner = await client.query<{ id: string }>(`
      SELECT d.id FROM hms.${table} d
      JOIN hms.encounters e ON e.id=d.encounter_id
      JOIN hms.facilities f ON f.id=e.facility_id
      WHERE d.id=$1 AND d.patient_id=$2 AND d.encounter_id=$3 AND f.organization_id=$4
      FOR SHARE OF d,e,f
    `, [resourceId, event.patient_id, event.encounter_id, actor.organizationId]);
    if (!owner.rows[0]) throw new NotFoundError('The owner-domain record was not found for this patient and encounter.');
    await client.query(`UPDATE hms.emergency_action_requests SET status='acknowledged',destination_resource_id=$2,completed_at=now() WHERE id=$1`, [request.id, resourceId]);
    const result = await client.query<EventRow>(`UPDATE hms.emergency_events ee SET workflow_status='closed',requested_disposition=NULL,disposition=ee.requested_disposition,closed_at=now(),ended_at=coalesce(ended_at,now()),version=version+1 WHERE id=$1 AND version=$2 RETURNING ${eventColumns}`, [eventId, event.version]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Emergency episode changed while acknowledging the destination.');
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_disposition.acknowledged', entityType: 'emergency_event', entityId: eventId, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: event.workflow_status, version: event.version, requestStatus: 'pending_owner' }, newValues: { status: row.workflow_status, disposition: row.disposition, ownerDomain: table, ownerResourceId: resourceId, version: row.version }, requestId: requestId(reqId) ?? request.id });
    await finishRequest(client, acknowledgementCommand.id, 'completed', 'emergency_event', eventId);
    await finishRequest(client, request.id, 'acknowledged', 'emergency_event', eventId);
    return eventDto(row);
  });
}

export async function getEmergencyHistory(actor: Actor, eventId: string) {
  return transaction(async (client) => {
    const event = await getEvent(client, eventId, actor.organizationId);
    const result = await client.query(`SELECT al.id,al.action,al.entity_type,al.entity_id,al.user_id,al.old_values,al.new_values,al.reason,al.request_id,al.occurred_at,
        coalesce((SELECT NULLIF(coalesce(NULLIF(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)), '') FROM hms.staff s WHERE s.user_id = u.id AND s.organization_id = al.organization_id ORDER BY s.updated_at DESC LIMIT 1), u.username, u.email) AS actor_name
      FROM hms.audit_logs al LEFT JOIN hms.app_users u ON u.id = al.user_id
      WHERE al.organization_id=$1 AND al.entity_type='emergency_event' AND al.entity_id=$2 ORDER BY al.occurred_at,al.id`, [actor.organizationId, eventId]);
    return { eventId, patientId: event.patient_id, encounterId: event.encounter_id, items: result.rows };
  });
}

export async function getDispositionOwnerForAcknowledgement(actor: Actor, eventId: string) {
  return transaction(async (client) => {
    const event = await getEvent(client, eventId, actor.organizationId);
    const result = await client.query<{ destination_domain: string | null; status: string }>(`
      SELECT destination_domain,status
      FROM hms.emergency_action_requests
      WHERE organization_id=$1 AND encounter_id=$2 AND emergency_event_id=$3
        AND patient_id=$4 AND operation='disposition' AND status IN ('pending_owner','acknowledged')
      ORDER BY created_at DESC LIMIT 1
    `, [actor.organizationId, event.encounter_id, eventId, event.patient_id]);
    const domain = result.rows[0]?.destination_domain;
    if (!domain || !['admissions','transfers','discharges'].includes(domain)) throw new ConflictError('No valid owner-domain disposition is pending for this episode.');
    const expectedDisposition = result.rows[0].status === 'pending_owner' ? event.requested_disposition : event.disposition;
    if (result.rows[0].status === 'pending_owner' && event.workflow_status !== 'disposition_pending') throw new ConflictError('No owner-domain disposition is pending for this episode.');
    if (result.rows[0].status === 'acknowledged' && event.workflow_status !== 'closed') throw new ConflictError('The acknowledged owner-domain disposition is not closed.');
    if (dispositionOwner(expectedDisposition ?? '') !== domain) throw new ConflictError('Owner-domain destination does not match the event disposition.');
    return domain as 'admissions' | 'transfers' | 'discharges';
  });
}

export async function listEpisodeTriage(actor: Actor, eventId: string) {
  return transaction(async (client) => {
    const event = await getEvent(client, eventId, actor.organizationId);
    const result = await client.query<TriageRow>(`SELECT ${triageColumns} FROM hms.triage_assessments ta WHERE ta.emergency_event_id=$1 ORDER BY ta.revision_sequence DESC,ta.assessed_at DESC,ta.id DESC`, [eventId]);
    return { eventId, patientId: event.patient_id, encounterId: event.encounter_id, items: result.rows.map(triageDto) };
  });
}

async function createTriageDraft(client: PoolClient, input: {
  actor: Actor; actorRow: ActorRow; encounterId: string; patientId: string; eventId: string | null;
  body: Record<string, unknown>; key: string; operation: string; assessmentType: string; supersedesId?: string | null;
  reason?: string | null; reqId?: string | null;
}) {
  ensureTriageValues(input.body, false);
  const command = await claimRequest(client, { actor: input.actorRow, organizationId: input.actor.organizationId, encounterId: input.encounterId, eventId: input.eventId, patientId: input.patientId, operation: input.operation, key: input.key, body: { ...input.body, eventId: input.eventId, assessmentType: input.assessmentType, supersedesId: input.supersedesId ?? null, reason: input.reason ?? null } });
  if (command.replay) return { ...(await getTriage(client, command.resourceId!, input.actor.organizationId).then(triageDto)), replayed: true };
  const sequence = await client.query<{ next_sequence: number }>(`SELECT coalesce(max(revision_sequence),0)+1 AS next_sequence FROM hms.triage_assessments WHERE emergency_event_id IS NOT DISTINCT FROM $1`, [input.eventId]);
  const result = await client.query<TriageRow>(`
    INSERT INTO hms.triage_assessments AS ta
      (patient_id,encounter_id,emergency_event_id,triage_level,acuity_level,chief_complaint,
       arrival_mode_code,assessed_by_staff_id,assessed_at,pain_score,consciousness_code,notes,
       metadata,assessment_status,assessment_type,supersedes_assessment_id,revision_sequence,version,correction_reason)
    VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,now(),$8,$9,$10,'{}'::jsonb,'draft',$11,$12,$13,1,$14)
    RETURNING ${triageColumns}
  `, [input.patientId, input.encounterId, input.eventId, input.body.acuityLevel ?? null,
      input.body.chiefComplaint ?? null, input.body.arrivalModeCode ?? null, input.actorRow.staff_id,
      input.body.painScore ?? null, input.body.consciousnessCode ?? null, input.body.notes ?? null,
      input.assessmentType, input.supersedesId ?? null, sequence.rows[0].next_sequence, input.reason ?? null]);
  const row = result.rows[0];
  await addTriageHistory(client, { row, actor: input.actorRow, action: input.assessmentType === 'correction' ? 'correction_created' : input.assessmentType === 'reassessment' ? 'reassessment_created' : 'draft_created', reason: input.reason, requestId: requestId(input.reqId) ?? command.id, idempotencyKey: input.key });
  await writeAuditEvent(client, { organizationId: input.actor.organizationId, authUserId: input.actor.userId, action: `triage_assessment.${input.assessmentType === 'initial' ? 'created' : input.assessmentType + '_created'}`, entityType: 'triage_assessment', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id, newValues: { status: row.assessment_status, type: row.assessment_type, version: row.version, emergencyEventId: row.emergency_event_id }, reason: input.reason ?? undefined, requestId: requestId(input.reqId) ?? command.id });
  await finishRequest(client, command.id, 'completed', 'triage_assessment', row.id);
  return triageDto(row);
}

export async function createEpisodeTriage(actor: Actor, eventId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  return transaction(async (client) => {
    const event = await getEvent(client, eventId, actor.organizationId, true);
    if (['closed', 'cancelled', 'legacy_unclassified'].includes(event.workflow_status)) throw new ConflictError('Triage cannot be added to a terminal or unclassified episode.');
    const actorRow = await resolveActor(client, actor);
    const existing = await client.query<{ id: string; assessment_status: string }>(`SELECT id,assessment_status FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status IN ('draft','finalized') ORDER BY revision_sequence DESC LIMIT 1 FOR UPDATE`, [eventId]);
    if (existing.rows[0]?.assessment_status === 'draft') throw new ConflictError('Complete or void the current triage draft before starting another assessment.');
    const type = existing.rows.length ? 'reassessment' : 'initial';
    if (type === 'initial' && event.workflow_status !== 'awaiting_triage') throw new ConflictError('Initial triage is only available while awaiting triage.');
    return createTriageDraft(client, { actor, actorRow, encounterId: event.encounter_id, patientId: event.patient_id, eventId, body, key, operation: type === 'initial' ? 'triage_create' : 'triage_reassess', assessmentType: type, supersedesId: existing.rows[0]?.id, reqId });
  });
}

export async function createPatientTriage(actor: Actor, patientId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const encounterId = typeof body.encounterId === 'string' ? body.encounterId : '';
  const eventId = typeof body.emergencyEventId === 'string' ? body.emergencyEventId : null;
  if (!encounterId) throw new ValidationError('encounterId is required for patient-scoped triage creation.');
  if (typeof body.patientId === 'string' && body.patientId !== patientId) throw new ValidationError('The body patientId does not match the patient route.');
  return transaction(async (client) => {
    const encounter = await scopedEncounter(client, encounterId, actor.organizationId);
    if (encounter.patient_id !== patientId) throw new ValidationError('The route patientId does not match the encounter patient.');
    let eventType: 'initial' | 'reassessment' = 'initial';
    let supersedesId: string | null = null;
    if (eventId) {
      const event = await getEvent(client, eventId, actor.organizationId, true);
      if (event.patient_id !== patientId || event.encounter_id !== encounterId) throw new ValidationError('The episode does not match the patient and encounter route.');
      if (['closed','cancelled','legacy_unclassified'].includes(event.workflow_status)) throw new ConflictError('Triage cannot be added to a terminal or unclassified episode.');
      const latest = await client.query<{ id: string; assessment_status: string }>(`SELECT id,assessment_status FROM hms.triage_assessments WHERE emergency_event_id=$1 AND assessment_status IN ('draft','finalized') ORDER BY revision_sequence DESC LIMIT 1 FOR UPDATE`, [eventId]);
      if (latest.rows[0]?.assessment_status === 'draft') throw new ConflictError('Complete or void the current triage draft before starting another assessment.');
      if (latest.rows[0]) {
        eventType = 'reassessment';
        supersedesId = latest.rows[0].id;
      } else if (event.workflow_status !== 'awaiting_triage') {
        throw new ConflictError('Initial triage is only available while awaiting triage.');
      }
    }
    const actorRow = await resolveActor(client, actor);
    const fields = { ...body };
    delete fields.encounterId;
    delete fields.emergencyEventId;
    return createTriageDraft(client, { actor, actorRow, encounterId, patientId, eventId, body: fields, key, operation: eventType === 'initial' ? 'triage_create' : 'triage_reassess', assessmentType: eventType, supersedesId, reqId });
  });
}

export async function finalizeTriage(actor: Actor, assessmentId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  return transaction(async (client) => {
    const old = await getTriage(client, assessmentId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Triage draft changed; reload before finalizing.');
    if (old.assessment_status !== 'draft') throw new ConflictError('Only a draft triage assessment can be finalized.');
    ensureTriageValues({ acuityLevel: old.acuity_level }, true);
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId: old.emergency_event_id, triageId: assessmentId, patientId: old.patient_id, operation: 'triage_finalize', key, body: { assessmentId, expectedVersion: version } });
    if (command.replay) return { ...(await getTriage(client, command.resourceId!, actor.organizationId).then(triageDto)), replayed: true };
    const result = await client.query<TriageRow>(`UPDATE hms.triage_assessments ta SET assessment_status='finalized',finalized_at=now(),version=version+1 WHERE id=$1 AND version=$2 RETURNING ${triageColumns}`, [assessmentId, version]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Triage draft changed; reload before finalizing.');
    await addTriageHistory(client, { row, actor: actorRow, action: 'finalized', old: snapshot(old), requestId: requestId(reqId) ?? command.id, idempotencyKey: key });
    if (row.emergency_event_id) {
      const event = await getEvent(client, row.emergency_event_id, actor.organizationId, true);
      if (event.workflow_status === 'awaiting_triage') {
        await client.query(`UPDATE hms.emergency_events SET workflow_status='triaged',version=version+1 WHERE id=$1`, [event.id]);
        await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'emergency_episode.triaged', entityType: 'emergency_event', entityId: event.id, patientId: event.patient_id, encounterId: event.encounter_id, oldValues: { status: event.workflow_status, version: event.version }, newValues: { status: 'triaged', version: event.version + 1 }, requestId: requestId(reqId) ?? command.id });
      }
    }
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'triage_assessment.finalized', entityType: 'triage_assessment', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.assessment_status, version }, newValues: { status: row.assessment_status, version: row.version, acuityLevel: row.acuity_level }, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'triage_assessment', row.id);
    return triageDto(row);
  });
}

export async function patchTriageDraft(actor: Actor, assessmentId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  return transaction(async (client) => {
    const old = await getTriage(client, assessmentId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Triage draft changed; reload before editing.');
    if (old.assessment_status !== 'draft') throw new ConflictError('Only draft triage assessments can be edited.');
    ensureTriageValues(body, false);
    const actorRow = await resolveActor(client, actor);
    const fields: Array<[string, string]> = [['acuityLevel','acuity_level'],['chiefComplaint','chief_complaint'],['arrivalModeCode','arrival_mode_code'],['painScore','pain_score'],['consciousnessCode','consciousness_code'],['notes','notes']];
    if (!fields.some(([input]) => Object.hasOwn(body, input))) throw new ValidationError('No editable triage fields were supplied.');
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId: old.emergency_event_id, triageId: assessmentId, patientId: old.patient_id, operation: 'transition', key, body: { assessmentId, expectedVersion: version, fields: Object.fromEntries(fields.filter(([input]) => Object.hasOwn(body, input)).map(([input]) => [input, body[input]])) } });
    if (command.replay) return { ...(await getTriage(client, command.resourceId!, actor.organizationId).then(triageDto)), replayed: true };
    const result = await client.query<TriageRow>(`UPDATE hms.triage_assessments ta SET acuity_level=CASE WHEN $3::boolean THEN $4 ELSE acuity_level END,chief_complaint=CASE WHEN $5::boolean THEN $6 ELSE chief_complaint END,arrival_mode_code=CASE WHEN $7::boolean THEN $8 ELSE arrival_mode_code END,pain_score=CASE WHEN $9::boolean THEN $10 ELSE pain_score END,consciousness_code=CASE WHEN $11::boolean THEN $12 ELSE consciousness_code END,notes=CASE WHEN $13::boolean THEN $14 ELSE notes END,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${triageColumns}`, [assessmentId,version,Object.hasOwn(body,'acuityLevel'),body.acuityLevel ?? null,Object.hasOwn(body,'chiefComplaint'),body.chiefComplaint ?? null,Object.hasOwn(body,'arrivalModeCode'),body.arrivalModeCode ?? null,Object.hasOwn(body,'painScore'),body.painScore ?? null,Object.hasOwn(body,'consciousnessCode'),body.consciousnessCode ?? null,Object.hasOwn(body,'notes'),body.notes ?? null]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Triage draft changed; reload before editing.');
    await addTriageHistory(client, { row, actor: actorRow, action: 'draft_updated', old: snapshot(old), requestId: requestId(reqId) ?? command.id, idempotencyKey: key });
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'triage_assessment.draft_updated', entityType: 'triage_assessment', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { version }, newValues: { version: row.version }, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'triage_assessment', row.id);
    return triageDto(row);
  });
}

async function addAssessmentLineage(actor: Actor, sourceId: string, body: Record<string, unknown>, key: string, reqId: string | null | undefined, mode: 'reassessment' | 'correction') {
  const version = requireVersion(body.expectedVersion);
  const reason = mode === 'correction' ? (typeof body.reason === 'string' ? body.reason.trim() : '') : (typeof body.reason === 'string' ? body.reason.trim() : null);
  if (mode === 'correction' && (!reason || reason.length > 2000)) throw new ValidationError('A correction reason from 1 to 2000 characters is required.');
  return transaction(async (client) => {
    const source = await getTriage(client, sourceId, actor.organizationId, true);
    if (source.version !== version) throw new ConflictError('Triage assessment changed; reload before creating a lineage entry.');
    if (source.assessment_status !== 'finalized') throw new ConflictError(`${mode} requires a finalized source assessment.`);
    if ((await client.query(`SELECT 1 FROM hms.triage_assessments WHERE supersedes_assessment_id=$1 LIMIT 1`, [sourceId])).rowCount) throw new ConflictError('This assessment already has a later lineage entry.');
    const event = source.emergency_event_id ? await getEvent(client, source.emergency_event_id, actor.organizationId, true) : null;
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: source.encounter_id, eventId: source.emergency_event_id, triageId: source.id, patientId: source.patient_id, operation: mode === 'reassessment' ? 'triage_reassess' : 'triage_correct', key, body: { assessmentId: sourceId, expectedVersion: version, ...body, reason } });
    if (command.replay) return { ...(await getTriage(client, command.resourceId!, actor.organizationId).then(triageDto)), replayed: true };
    if (mode === 'correction') await client.query(`UPDATE hms.triage_assessments SET assessment_status='superseded',version=version+1 WHERE id=$1 AND version=$2`, [source.id, version]);
    const values = { ...body };
    delete values.expectedVersion;
    delete values.reason;
    const row = await createTriageDraft(client, { actor, actorRow, encounterId: source.encounter_id, patientId: source.patient_id, eventId: source.emergency_event_id, body: values, key: `${key}:lineage`, operation: 'triage_create', assessmentType: mode, supersedesId: source.id, reason: reason ?? null, reqId });
    const record = await client.query<TriageRow>(`SELECT ${triageColumns} FROM hms.triage_assessments ta WHERE ta.id=$1`, [row.id]);
    if (mode === 'correction') await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'triage_assessment.superseded', entityType: 'triage_assessment', entityId: source.id, patientId: source.patient_id, encounterId: source.encounter_id, oldValues: { status: source.assessment_status, version }, newValues: { status: 'superseded', version: version + 1, replacementId: row.id }, reason: reason ?? undefined, requestId: requestId(reqId) ?? command.id });
    if (event && event.workflow_status === 'closed') throw new ConflictError('A closed Emergency episode cannot receive a new triage assessment.');
    await finishRequest(client, command.id, 'completed', 'triage_assessment', record.rows[0].id);
    return row;
  });
}

export async function createReassessment(actor: Actor, sourceId: string, body: Record<string, unknown>, key: string, reqId?: string | null) { return addAssessmentLineage(actor, sourceId, body, key, reqId, 'reassessment'); }
export async function createCorrection(actor: Actor, sourceId: string, body: Record<string, unknown>, key: string, reqId?: string | null) { return addAssessmentLineage(actor, sourceId, body, key, reqId, 'correction'); }

export async function voidTriage(actor: Actor, assessmentId: string, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const version = requireVersion(body.expectedVersion);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 2000) throw new ValidationError('A void reason from 1 to 2000 characters is required.');
  return transaction(async (client) => {
    const old = await getTriage(client, assessmentId, actor.organizationId, true);
    if (old.version !== version) throw new ConflictError('Triage assessment changed; reload before voiding.');
    if (!['draft','finalized'].includes(old.assessment_status)) throw new ConflictError('This triage assessment cannot be voided in its current state.');
    const actorRow = await resolveActor(client, actor);
    const command = await claimRequest(client, { actor: actorRow, organizationId: actor.organizationId, encounterId: old.encounter_id, eventId: old.emergency_event_id, triageId: assessmentId, patientId: old.patient_id, operation: 'triage_void', key, body: { assessmentId, reason, expectedVersion: version } });
    if (command.replay) return { ...(await getTriage(client, command.resourceId!, actor.organizationId).then(triageDto)), replayed: true };
    const result = await client.query<TriageRow>(`UPDATE hms.triage_assessments ta SET assessment_status='voided',voided_at=now(),void_reason=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING ${triageColumns}`, [assessmentId,version,reason]);
    const row = result.rows[0];
    if (!row) throw new ConflictError('Triage assessment changed; reload before voiding.');
    await addTriageHistory(client, { row, actor: actorRow, action: 'voided', old: snapshot(old), reason, requestId: requestId(reqId) ?? command.id, idempotencyKey: key });
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'triage_assessment.voided', entityType: 'triage_assessment', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: old.assessment_status, version }, newValues: { status: row.assessment_status, version: row.version }, reason, requestId: requestId(reqId) ?? command.id });
    await finishRequest(client, command.id, 'completed', 'triage_assessment', row.id);
    return triageDto(row);
  });
}

export async function getTriageHistory(actor: Actor, assessmentId: string) {
  return transaction(async (client) => {
    const assessment = await getTriage(client, assessmentId, actor.organizationId);
    const result = await client.query(`SELECT id,triage_assessment_id,sequence_number,action_type,previous_assessment_id,old_snapshot,new_snapshot,reason,actor_user_id,actor_staff_id,request_id,occurred_at FROM hms.triage_assessment_history WHERE triage_assessment_id=$1 AND patient_id=$2 AND encounter_id=$3 ORDER BY sequence_number,id`, [assessmentId, assessment.patient_id, assessment.encounter_id]);
    return { assessmentId, items: result.rows };
  });
}

export async function listPatientTriage(actor: Actor, patientId: string, query: URLSearchParams) {
  const page = Math.max(1, Math.min(100000, Number(query.get('page') || 1)));
  const limit = Math.max(1, Math.min(100, Number(query.get('limit') || 20)));
  return transaction(async (client) => {
    const patient = await client.query(`SELECT id FROM hms.patients WHERE id=$1 AND organization_id=$2`, [patientId, actor.organizationId]);
    if (!patient.rowCount) throw new NotFoundError('Patient was not found in this organization.');
    const result = await client.query<TriageRow & { total_count: string }>(`SELECT ${triageColumns},count(*) OVER() AS total_count FROM hms.triage_assessments ta JOIN hms.encounters e ON e.id=ta.encounter_id JOIN hms.facilities f ON f.id=e.facility_id WHERE ta.patient_id=$1 AND f.organization_id=$2 ORDER BY ta.assessed_at DESC,ta.id DESC LIMIT $3 OFFSET $4`, [patientId,actor.organizationId,limit,(page-1)*limit]);
    const total = result.rows.length ? Number(result.rows[0].total_count) : 0;
    return { data: result.rows.map(triageDto), meta: { total,page,limit,totalPages: total ? Math.ceil(total/limit) : 0 } };
  });
}

export async function getTriageAssessment(actor: Actor, assessmentId: string) {
  return transaction(async (client) => triageDto(await getTriage(client, assessmentId, actor.organizationId)));
}

export async function createProvisionalPatient(actor: Actor, body: Record<string, unknown>, key: string, reqId?: string | null) {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 2000) throw new ValidationError('A reason for unknown-patient registration is required.');
  return transaction(async (client) => {
    const actorRow = await resolveActor(client, actor);
    const keyValue = requireKey(key);
    const sexAtBirth = body.sexAtBirth === 'male' || body.sexAtBirth === 'female' ? body.sexAtBirth : 'unknown';
    const age = typeof body.approximateAgeYears === 'number' ? body.approximateAgeYears : null;
    const idemHash = hash(sexAtBirth === 'unknown' && age === null ? { reason } : { reason, sexAtBirth, age });
    const provisionalIdentifier = createHash('sha256').update(`${actor.organizationId}:${keyValue}`).digest('hex').slice(0, 32);
    const existing = await client.query<{ id: string; identity_status: string }>(`SELECT id,identity_status FROM hms.patients WHERE organization_id=$1 AND provisional_identifier=$2 FOR UPDATE`, [actor.organizationId, provisionalIdentifier]);
    if (existing.rows[0]) {
      const history = await client.query<{ evidence_reference: string | null }>(`SELECT evidence_reference FROM hms.patient_identity_history WHERE patient_id=$1 AND action_type='provisional_created' ORDER BY occurred_at LIMIT 1`, [existing.rows[0].id]);
      if (history.rows[0]?.evidence_reference !== idemHash) throw new ConflictError('Idempotency-Key was already used with a different patient registration request.');
      return { id: existing.rows[0].id, identityStatus: existing.rows[0].identity_status, replayed: true };
    }
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.patients (organization_id,medical_record_number,first_name,last_name,status,identity_status,provisional_identifier,metadata) VALUES ($1,NULL,NULL,NULL,'active','provisional',$2,'{}'::jsonb) ON CONFLICT (organization_id,provisional_identifier) WHERE provisional_identifier IS NOT NULL DO NOTHING RETURNING id`, [actor.organizationId, provisionalIdentifier]);
    const patientId = inserted.rows[0]?.id;
    if (!patientId) throw new ConflictError('A provisional patient request with this key is already being processed. Retry the same request.');
    // M1: a readable temporary name, e.g. "Unidentified male, about 40 (U-1A2B3C)"; MRN and first name stay empty until identified.
    const code = `U-${provisionalIdentifier.slice(0, 6).toUpperCase()}`;
    const label = `Unidentified ${sexAtBirth === 'unknown' ? 'patient' : sexAtBirth}${age !== null ? `, about ${age}` : ''} (${code})`;
    const birthYear = age !== null ? new Date().getUTCFullYear() - age : null;
    await client.query(`UPDATE hms.patients SET preferred_name=$2, sex_at_birth=$3, date_of_birth=$4, date_of_birth_estimated=$5, metadata = metadata || jsonb_build_object('provisionalCode', $6::text, 'arrivalNote', $7::text) WHERE id=$1`,
      [patientId, label, sexAtBirth, birthYear !== null ? `${birthYear}-01-01` : null, birthYear !== null, code, reason]);
    await client.query(`INSERT INTO hms.patient_identity_history (patient_id,action_type,reason,evidence_reference,actor_user_id,request_id) VALUES ($1,'provisional_created',$2,$3,$4,$5)`, [patientId,reason,idemHash,actorRow.id,requestId(reqId)]);
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'patient.provisional_created', entityType: 'patient', entityId: patientId, newValues: { identityStatus: 'provisional' }, reason, requestId: requestId(reqId) ?? undefined });
    return { id: patientId, identityStatus: 'provisional', displayName: label, provisionalCode: code, replayed: false };
  });
}

export async function reconcileProvisionalPatient(actor: Actor, provisionalId: string, body: Record<string, unknown>, reqId?: string | null) {
  const canonicalId = typeof body.canonicalPatientId === 'string' ? body.canonicalPatientId : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const evidence = typeof body.evidenceReference === 'string' ? body.evidenceReference.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(canonicalId) || !reason || reason.length > 2000 || !evidence || evidence.length > 500) throw new ValidationError('canonicalPatientId, reason, and an evidenceReference are required.');
  return transaction(async (client) => {
    const actorRow = await resolveActor(client, actor);
    const provisional = await client.query<{ id: string; identity_status: string; merged_into_patient_id: string | null }>(`SELECT id,identity_status,merged_into_patient_id FROM hms.patients WHERE id=$1 AND organization_id=$2 FOR UPDATE`, [provisionalId,actor.organizationId]);
    if (!provisional.rows[0]) throw new NotFoundError('Provisional patient was not found in this organization.');
    const canonical = await client.query<{ id: string; identity_status: string }>(`SELECT id,identity_status FROM hms.patients WHERE id=$1 AND organization_id=$2 AND identity_status='identified' FOR SHARE`, [canonicalId,actor.organizationId]);
    if (!canonical.rows[0]) throw new NotFoundError('Canonical identified patient was not found in this organization.');
    if (provisionalId === canonicalId) throw new ValidationError('A patient cannot be reconciled to itself.');
    if (provisional.rows[0].identity_status === 'merged') {
      if (provisional.rows[0].merged_into_patient_id === canonicalId) return { id: provisionalId, identityStatus: 'merged', canonicalPatientId: canonicalId, replayed: true };
      throw new ConflictError('This provisional identity was already reconciled to a different patient.');
    }
    if (provisional.rows[0].identity_status !== 'provisional') throw new ConflictError('Only a provisional identity can be reconciled.');
    const cycle = await client.query(`WITH RECURSIVE chain(id,merged_into_patient_id) AS (SELECT id,merged_into_patient_id FROM hms.patients WHERE id=$1 UNION ALL SELECT p.id,p.merged_into_patient_id FROM hms.patients p JOIN chain c ON p.id=c.merged_into_patient_id) SELECT 1 FROM chain WHERE id=$2 LIMIT 1`, [canonicalId,provisionalId]);
    if (cycle.rowCount) throw new ConflictError('The identity reconciliation would create a patient-link cycle.');
    await client.query(`UPDATE hms.patients SET identity_status='merged',merged_into_patient_id=$2,updated_at=now() WHERE id=$1`, [provisionalId,canonicalId]);
    await client.query(`INSERT INTO hms.patient_identity_history (patient_id,canonical_patient_id,action_type,reason,evidence_reference,actor_user_id,request_id) VALUES ($1,$2,'identity_reconciled',$3,$4,$5,$6)`, [provisionalId,canonicalId,reason,evidence,actorRow.id,requestId(reqId)]);
    await writeAuditEvent(client, { organizationId: actor.organizationId, authUserId: actor.userId, action: 'patient.identity_reconciled', entityType: 'patient', entityId: provisionalId, oldValues: { identityStatus: 'provisional' }, newValues: { identityStatus: 'merged', canonicalPatientId: canonicalId }, reason, requestId: requestId(reqId) ?? undefined });
    return { id: provisionalId, identityStatus: 'merged', canonicalPatientId: canonicalId, replayed: false };
  });
}
