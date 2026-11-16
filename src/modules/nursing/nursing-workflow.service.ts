import type { PoolClient, QueryResultRow } from 'pg';
import { z } from 'zod';
import { transaction, query } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { canTransitionNursingTask, clampNursingPage } from './nursing-workflow.rules.mjs';

export type NursingActor = { appUserId: string; staffId: string };
export type NursingRequestMeta = { requestId?: string };

const uuid = z.uuid();
const optionalUuid = uuid.nullable().optional();
const dateTime = z.string().datetime({ offset: true });
const shortText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const metadataSchema = z.record(z.string(), z.unknown()).optional();

const assessmentInput = z.object({
  patientId: uuid, encounterId: uuid, admissionId: optionalUuid,
  assessmentType: optionalText(100), assessedAt: dateTime.nullable().optional(),
  summary: optionalText(4000), fallRisk: optionalText(100), pressureInjuryRisk: optionalText(100),
  nutritionRisk: optionalText(100), mobilityStatus: optionalText(100), careNeeds: optionalText(4000),
  metadata: metadataSchema,
}).strict();

const taskInput = z.object({
  patientId: uuid, encounterId: optionalUuid, admissionId: optionalUuid,
  assignedToStaffId: optionalUuid, taskType: shortText(100), description: shortText(2000),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  dueAt: dateTime.nullable().optional(),
}).strict();

const assessmentCorrection = z.object({
  reason: shortText(2000),
  changes: z.object({
    assessmentType: optionalText(100), summary: optionalText(4000), fallRisk: optionalText(100),
    pressureInjuryRisk: optionalText(100), nutritionRisk: optionalText(100),
    mobilityStatus: optionalText(100), careNeeds: optionalText(4000), metadata: metadataSchema,
  }).strict().refine((changes) => Object.keys(changes).length > 0, 'At least one correction field is required.'),
}).strict();

const transitionInput = z.object({
  action: z.enum(['start', 'complete', 'cancel', 'assign', 'follow_up']),
  reason: optionalText(2000), assignedToStaffId: optionalUuid, resultNote: optionalText(4000),
}).strict().superRefine((value, context) => {
  if ((value.action === 'cancel' || value.action === 'follow_up') && !value.reason) context.addIssue({ code: 'custom', path: ['reason'], message: 'A reason is required for this task disposition.' });
  if (value.action === 'assign' && !value.assignedToStaffId) context.addIssue({ code: 'custom', path: ['assignedToStaffId'], message: 'Select an assignee.' });
});

export function parseNursingInput<T>(schema: z.ZodType<T>, input: unknown, label: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError('Invalid ' + label + '.', result.error.issues);
  return result.data;
}

export async function findNursingActor(client: PoolClient, organizationId: string, authUserId: string): Promise<NursingActor> {
  const result = await client.query<{ app_user_id: string; staff_id: string }>(
    'SELECT u.id AS app_user_id, s.id AS staff_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2 WHERE u.auth_user_id=$1 AND u.status=\'active\' ORDER BY s.updated_at DESC,s.id LIMIT 1',
    [authUserId, organizationId],
  );
  const actor = result.rows[0];
  if (!actor) throw new NotFoundError('An active staff identity for this account was not found in the organization.');
  return { appUserId: actor.app_user_id, staffId: actor.staff_id };
}

export async function requireNursingStaff(client: PoolClient, organizationId: string, staffId: string | null | undefined) {
  if (!staffId) return null;
  const result = await client.query<{ id: string }>(
    'SELECT id FROM hms.staff WHERE id=$1 AND organization_id=$2 LIMIT 1',
    [staffId, organizationId],
  );
  if (!result.rows[0]) throw new NotFoundError('Staff member was not found in this organization.');
  return staffId;
}

export async function requireNursingPatientEncounter(
  client: PoolClient, organizationId: string, patientId: string,
  encounterId: string | null | undefined, admissionId: string | null | undefined,
  requireActiveAdmission = false,
  lockAdmission = false,
) {
  if (admissionId && lockAdmission) {
    const locked = await client.query(
      'SELECT a.id FROM hms.admissions a JOIN hms.encounters e ON e.id=a.encounter_id JOIN hms.facilities f ON f.id=e.facility_id JOIN hms.patients p ON p.id=a.patient_id WHERE a.id=$1 AND a.patient_id=$2 AND a.encounter_id=$3 AND a.status=\'admitted\' AND p.organization_id=$4 AND f.organization_id=$4 FOR UPDATE OF a',
      [admissionId,patientId,encounterId,organizationId],
    );
    if (!locked.rows[0]) throw new NotFoundError('An active matching admission was not found in this organization.');
  }
  const result = await client.query<{ patient_id: string; encounter_id: string | null; admission_id: string | null }>(
    'SELECT p.id AS patient_id,e.id AS encounter_id,a.id AS admission_id ' +
    'FROM hms.patients p ' +
    'LEFT JOIN hms.encounters e ON e.id=$3::uuid AND e.patient_id=p.id ' +
    'LEFT JOIN hms.facilities f ON f.id=e.facility_id AND f.organization_id=p.organization_id ' +
    'LEFT JOIN hms.admissions a ON a.id=$4::uuid AND a.patient_id=p.id AND a.encounter_id=e.id AND ($5::boolean=false OR a.status=\'admitted\') ' +
    'WHERE p.id=$2 AND p.organization_id=$1 ' +
    'AND ($3::uuid IS NULL OR (e.id IS NOT NULL AND f.id IS NOT NULL)) ' +
    'AND ($4::uuid IS NULL OR a.id IS NOT NULL) LIMIT 1',
    [organizationId, patientId, encounterId ?? null, admissionId ?? null, requireActiveAdmission],
  );
  if (!result.rows[0]) throw new NotFoundError('The patient, encounter, admission, or organization relationship was not found.');
  return result.rows[0];
}

export async function writeNursingAudit(
  client: PoolClient, organizationId: string, authUserId: string, action: string,
  entityType: string, entityId: string,
  context: { patientId?: string; encounterId?: string; oldValues?: unknown; newValues?: unknown; reason?: string },
  meta?: NursingRequestMeta,
) {
  await writeAuditEvent(client, {
    organizationId, authUserId, action, entityType, entityId,
    patientId: context.patientId, encounterId: context.encounterId,
    oldValues: context.oldValues, newValues: context.newValues, reason: context.reason,
    requestId: meta?.requestId?.trim().slice(0, 150) || undefined,
  });
}

export async function createNursingAssessment(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(assessmentInput, input, 'Nursing assessment');
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    await requireNursingPatientEncounter(client, organizationId, data.patientId, data.encounterId, data.admissionId, Boolean(data.admissionId), Boolean(data.admissionId));
    const result = await client.query(
      'INSERT INTO hms.nursing_assessments (patient_id,encounter_id,admission_id,assessment_type,assessed_by_staff_id,assessed_at,summary,fall_risk,pressure_injury_risk,nutrition_risk,mobility_status,care_needs,metadata,workflow_status) ' +
      'VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz,now()),$7,$8,$9,$10,$11,$12,$13,\'draft\') RETURNING *',
      [data.patientId,data.encounterId,data.admissionId ?? null,data.assessmentType ?? null,actor.staffId,data.assessedAt ?? null,
        data.summary ?? null,data.fallRisk ?? null,data.pressureInjuryRisk ?? null,data.nutritionRisk ?? null,
        data.mobilityStatus ?? null,data.careNeeds ?? null,data.metadata ?? {}],
    );
    const row = result.rows[0];
    await writeNursingAudit(client, organizationId, authUserId, 'NURSING_ASSESSMENT_CREATED', 'nursing_assessments', row.id, {
      patientId: row.patient_id, encounterId: row.encounter_id, newValues: { status: 'draft', assessmentType: row.assessment_type },
    }, meta);
    return row;
  });
}

export async function finalizeNursingAssessment(organizationId: string, authUserId: string, assessmentId: string, meta?: NursingRequestMeta) {
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    const locked = await client.query(
      'SELECT na.* FROM hms.nursing_assessments na JOIN hms.patients p ON p.id=na.patient_id WHERE na.id=$1 AND p.organization_id=$2 FOR UPDATE OF na',
      [assessmentId, organizationId],
    );
    const row = locked.rows[0];
    if (!row) throw new NotFoundError('Nursing assessment was not found.');
    if (row.workflow_status !== 'draft') throw new ConflictError('Only a draft assessment can be finalized.');
    const result = await client.query(
      'UPDATE hms.nursing_assessments SET workflow_status=\'final\',finalized_at=now(),finalized_by_staff_id=$3 WHERE id=$1 AND workflow_status=\'draft\' AND patient_id=$2 RETURNING *',
      [assessmentId, row.patient_id, actor.staffId],
    );
    const finalized = result.rows[0];
    if (!finalized) throw new ConflictError('Assessment changed before finalization; reload and try again.');
    await writeNursingAudit(client, organizationId, authUserId, 'NURSING_ASSESSMENT_FINALIZED', 'nursing_assessments', assessmentId, {
      patientId: row.patient_id, encounterId: row.encounter_id, oldValues: { status: 'draft' }, newValues: { status: 'final' },
    }, meta);
    return finalized;
  });
}

const assessmentColumns: Record<string, string> = {
  assessmentType: 'assessment_type', summary: 'summary', fallRisk: 'fall_risk',
  pressureInjuryRisk: 'pressure_injury_risk', nutritionRisk: 'nutrition_risk',
  mobilityStatus: 'mobility_status', careNeeds: 'care_needs', metadata: 'metadata',
};

export async function correctNursingAssessment(organizationId: string, authUserId: string, assessmentId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(assessmentCorrection, input, 'assessment correction');
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    const locked = await client.query(
      'SELECT na.* FROM hms.nursing_assessments na JOIN hms.patients p ON p.id=na.patient_id WHERE na.id=$1 AND p.organization_id=$2 FOR UPDATE OF na',
      [assessmentId, organizationId],
    );
    const old = locked.rows[0];
    if (!old) throw new NotFoundError('Nursing assessment was not found.');
    if (old.workflow_status === 'draft') throw new ConflictError('Finalize the assessment before using the correction workflow.');
    const nextVersion = await client.query<{ next_version: number }>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.nursing_assessment_revisions WHERE assessment_id=$1',
      [assessmentId],
    );
    await client.query(
      'INSERT INTO hms.nursing_assessment_revisions (assessment_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [assessmentId,nextVersion.rows[0].next_version,JSON.stringify(old),data.reason,actor.appUserId,actor.staffId],
    );
    const values: unknown[] = [assessmentId, organizationId];
    const sets = Object.entries(data.changes).filter(([, value]) => value !== undefined).map(([key, value]) => {
      const column = assessmentColumns[key];
      if (!column) return '';
      values.push(value);
      return column + '=$' + values.length + (key === 'metadata' ? '::jsonb' : '');
    }).filter(Boolean);
    sets.push("workflow_status='corrected'");
    const result = await client.query(
      'UPDATE hms.nursing_assessments na SET ' + sets.join(',') +
      ' FROM hms.patients p WHERE na.id=$1 AND na.patient_id=p.id AND p.organization_id=$2 RETURNING na.*',
      values,
    );
    const revised = result.rows[0];
    if (!revised) throw new NotFoundError('Nursing assessment was not found.');
    await writeNursingAudit(client, organizationId, authUserId, 'NURSING_ASSESSMENT_CORRECTED', 'nursing_assessments', assessmentId, {
      patientId: old.patient_id, encounterId: old.encounter_id,
      oldValues: { status: old.workflow_status ?? 'legacy_final' },
      newValues: { status: 'corrected', version: nextVersion.rows[0].next_version }, reason: data.reason,
    }, meta);
    return revised;
  });
}

async function recordTaskEvent(client: PoolClient, organizationId: string, task: QueryResultRow, actor: NursingActor, event: string, fromStatus: string | null, toStatus: string | null, previousAssignee: string | null, nextAssignee: string | null, reason?: string) {
  await client.query(
    'INSERT INTO hms.nursing_task_events (organization_id,task_id,event_type,from_status,to_status,previous_assignee_staff_id,next_assignee_staff_id,actor_user_id,actor_staff_id,reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [organizationId,task.id,event,fromStatus,toStatus,previousAssignee,nextAssignee,actor.appUserId,actor.staffId,reason ?? null],
  );
}

export async function createNursingTask(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(taskInput, input, 'Nursing task');
  if (!data.encounterId && data.admissionId) throw new ValidationError('An admission-linked task must include its encounter.');
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    let encounterId=data.encounterId??null;
    let admissionId=data.admissionId??null;
    if(!admissionId){
      const active=await client.query<{id:string;encounter_id:string}>(
        'SELECT a.id,a.encounter_id FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id WHERE a.patient_id=$1 AND p.organization_id=$2 AND a.status=\'admitted\' AND ($3::uuid IS NULL OR a.encounter_id=$3) ORDER BY a.admitted_at DESC,a.id FOR UPDATE OF a',
        [data.patientId,organizationId,encounterId],
      );
      if(active.rows.length>1)throw new ValidationError('Select the admission encounter for this patient before creating a Nursing task.');
      if(active.rows[0]){admissionId=active.rows[0].id;encounterId=encounterId??active.rows[0].encounter_id;}
    }
    await requireNursingPatientEncounter(client, organizationId, data.patientId, encounterId, admissionId, Boolean(admissionId), Boolean(admissionId));
    await requireNursingStaff(client, organizationId, data.assignedToStaffId);
    const result = await client.query(
      'INSERT INTO hms.nursing_tasks (patient_id,encounter_id,admission_id,assigned_to_staff_id,created_by_staff_id,task_type,description,priority,status,due_at,created_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,\'pending\',$9,now()) RETURNING *',
      [data.patientId,encounterId,admissionId,data.assignedToStaffId ?? null,
        actor.staffId,data.taskType,data.description,data.priority,data.dueAt ?? null],
    );
    const task = result.rows[0];
    await recordTaskEvent(client, organizationId, task, actor, 'created', null, 'pending', null, task.assigned_to_staff_id ?? null);
    await writeNursingAudit(client, organizationId, authUserId, 'NURSING_TASK_CREATED', 'nursing_tasks', task.id, {
      patientId: task.patient_id, encounterId: task.encounter_id ?? undefined,
      newValues: { status: 'pending', priority: task.priority },
    }, meta);
    return task;
  });
}

export async function actOnNursingTask(organizationId: string, authUserId: string, taskId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(transitionInput, input, 'Nursing task action');
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    const locked = await client.query(
      'SELECT nt.* FROM hms.nursing_tasks nt JOIN hms.patients p ON p.id=nt.patient_id WHERE nt.id=$1 AND p.organization_id=$2 FOR UPDATE OF nt',
      [taskId, organizationId],
    );
    const task = locked.rows[0];
    if (!task) throw new NotFoundError('Nursing task was not found.');
    if (data.action === 'assign') {
      const assignee = await requireNursingStaff(client, organizationId, data.assignedToStaffId);
      if (task.status === 'completed' || task.status === 'cancelled') throw new ConflictError('A terminal task cannot be reassigned.');
      if (task.assigned_to_staff_id === assignee) return task;
      const update = await client.query(
        'UPDATE hms.nursing_tasks SET assigned_to_staff_id=$3 WHERE id=$1 AND patient_id=$2 AND status IN (\'pending\',\'in_progress\') RETURNING *',
        [taskId,task.patient_id,assignee],
      );
      const next = update.rows[0];
      if (!next) throw new ConflictError('Task changed before assignment; reload and try again.');
      await client.query(
        'INSERT INTO hms.nursing_task_events (organization_id,task_id,event_type,from_status,to_status,previous_assignee_staff_id,next_assignee_staff_id,actor_user_id,actor_staff_id,reason) VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9)',
        [organizationId,taskId,task.assigned_to_staff_id ? 'reassigned' : 'assigned',task.status,task.assigned_to_staff_id,assignee,actor.appUserId,actor.staffId,data.reason ?? null],
      );
      await writeNursingAudit(client, organizationId, authUserId, task.assigned_to_staff_id ? 'NURSING_TASK_REASSIGNED' : 'NURSING_TASK_ASSIGNED',
        'nursing_tasks',taskId,{patientId:task.patient_id,encounterId:task.encounter_id ?? undefined,
          oldValues:{assignedToStaffId:task.assigned_to_staff_id ?? null},newValues:{assignedToStaffId:assignee,status:task.status},reason:data.reason ?? undefined},meta);
      return next;
    }

    const nextStatus = data.action === 'start' ? 'in_progress' : data.action === 'complete' ? 'completed' : 'cancelled';
    if (!canTransitionNursingTask(task.status, nextStatus)) throw new ConflictError('Task cannot transition from ' + task.status + ' to ' + nextStatus + '.');
    const update = await client.query(
      'UPDATE hms.nursing_tasks SET status=$3,completed_at=CASE WHEN $3=\'completed\' THEN now() ELSE completed_at END,result_note=COALESCE($4,result_note) ' +
      'WHERE id=$1 AND patient_id=$2 AND status=$5 RETURNING *',
      [taskId,task.patient_id,nextStatus,data.resultNote ?? data.reason ?? null,task.status],
    );
    const next = update.rows[0];
    if (!next) throw new ConflictError('Task changed before the action completed; reload and try again.');
    const event = data.action === 'start' ? 'started' : data.action === 'complete' ? 'completed' : data.action === 'follow_up' ? 'dispositioned' : 'cancelled';
    await client.query(
      'INSERT INTO hms.nursing_task_events (organization_id,task_id,event_type,from_status,to_status,previous_assignee_staff_id,next_assignee_staff_id,actor_user_id,actor_staff_id,reason) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9)',
      [organizationId,taskId,event,task.status,nextStatus,task.assigned_to_staff_id,actor.appUserId,actor.staffId,data.reason ?? null],
    );
    const auditAction = data.action === 'follow_up' ? 'NURSING_TASK_FOLLOW_UP_DISPOSITIONED' : 'NURSING_TASK_' + nextStatus.toUpperCase();
    await writeNursingAudit(client, organizationId, authUserId, auditAction, 'nursing_tasks', taskId, {
      patientId: task.patient_id, encounterId: task.encounter_id ?? undefined,
      oldValues: { status: task.status }, newValues: { status: nextStatus }, reason: data.reason ?? undefined,
    }, meta);
    return next;
  });
}

export async function listNursingCensus(
  organizationId: string,
  filters: { search?: string | null; wardId?: string | null; limit?: unknown; offset?: unknown } = {},
  allowed: ReadonlySet<string> = new Set(),
) {
  const page = clampNursingPage(filters.limit ?? 50, filters.offset ?? 0);
  const search = filters.search?.trim().slice(0, 120) || null;
  const wardId = filters.wardId || null;
  const result = await query(
    'WITH scoped AS (' +
    'SELECT a.id AS \"admissionId\",a.patient_id AS \"patientId\",a.encounter_id AS \"encounterId\",a.admission_number AS \"admissionNumber\",a.admitted_at AS \"admittedAt\",a.status AS \"admissionStatus\",' +
    'p.medical_record_number AS \"medicalRecordNumber\",p.first_name AS \"firstName\",p.middle_name AS \"middleName\",p.last_name AS \"lastName\",p.preferred_name AS \"preferredName\",p.date_of_birth AS \"dateOfBirth\",p.sex_at_birth AS \"sexAtBirth\",' +
    'e.encounter_number AS \"encounterNumber\",f.name AS \"facilityName\",w.id AS \"wardId\",w.name AS \"wardName\",r.room_number AS \"roomNumber\",b.bed_number AS \"bedNumber\",' +
    (allowed.has('observations.read') ? 'latest.name AS \"latestVitalName\",latest.value_numeric AS \"latestVitalValue\",latest.value_text AS \"latestVitalText\",latest.unit AS \"latestVitalUnit\",latest.observed_at AS \"latestVitalAt\",' : 'NULL::text AS \"latestVitalName\",NULL::numeric AS \"latestVitalValue\",NULL::text AS \"latestVitalText\",NULL::text AS \"latestVitalUnit\",NULL::timestamptz AS \"latestVitalAt\",') +
    (allowed.has('care_plans.read') ? 'cp.title AS \"activeCarePlanTitle\",cp.id AS \"activeCarePlanId\",' : 'NULL::text AS \"activeCarePlanTitle\",NULL::uuid AS \"activeCarePlanId\",') +
    (allowed.has('nursing_tasks.read') ? 'COALESCE(tasks.pending_count,0)::int AS \"pendingTaskCount\" ' : 'NULL::int AS \"pendingTaskCount\" ') +
    'FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id AND p.organization_id=$1 ' +
    'JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=p.id ' +
    'JOIN hms.facilities f ON f.id=e.facility_id AND f.organization_id=$1 ' +
    'LEFT JOIN LATERAL (SELECT ba.bed_id FROM hms.bed_assignments ba WHERE ba.admission_id=a.id AND ba.status=\'active\' AND ba.ends_at IS NULL ORDER BY ba.starts_at DESC,ba.id DESC LIMIT 1) current_bed ON true ' +
    'LEFT JOIN hms.beds b ON b.id=current_bed.bed_id AND EXISTS (SELECT 1 FROM hms.wards bed_ward JOIN hms.facilities bed_facility ON bed_facility.id=bed_ward.facility_id WHERE bed_ward.id=b.ward_id AND bed_facility.organization_id=$1) ' +
    'LEFT JOIN hms.wards w ON w.id=b.ward_id LEFT JOIN hms.rooms r ON r.id=b.room_id AND r.ward_id=w.id ' +
    (allowed.has('observations.read') ? 'LEFT JOIN LATERAL (SELECT o.name,o.value_numeric,o.value_text,o.unit,o.observed_at FROM hms.observations o WHERE o.patient_id=p.id AND o.encounter_id=e.id AND o.category IN (\'vital-sign\',\'vital-signs\') ORDER BY o.observed_at DESC,o.id DESC LIMIT 1) latest ON true ' : '') +
    (allowed.has('care_plans.read') ? 'LEFT JOIN LATERAL (SELECT cp1.id,cp1.title FROM hms.care_plans cp1 WHERE cp1.patient_id=p.id AND cp1.status=\'active\' AND (cp1.encounter_id IS NULL OR cp1.encounter_id=e.id) ORDER BY cp1.starts_at DESC NULLS LAST,cp1.created_at DESC,cp1.id DESC LIMIT 1) cp ON true ' : '') +
    (allowed.has('nursing_tasks.read') ? 'LEFT JOIN LATERAL (SELECT count(*) AS pending_count FROM hms.nursing_tasks nt WHERE nt.patient_id=p.id AND (nt.admission_id=a.id OR nt.admission_id IS NULL) AND nt.status IN (\'pending\',\'in_progress\')) tasks ON true ' : '') +
    'WHERE a.status=\'admitted\' AND ($2::text IS NULL OR concat_ws(\' \',p.first_name,p.middle_name,p.last_name,p.preferred_name,p.medical_record_number) ILIKE \'%\'||$2||\'%\') AND ($3::uuid IS NULL OR w.id=$3)) ' +
    'SELECT scoped.*,count(*) OVER()::int AS total FROM scoped ORDER BY \"wardName\" NULLS LAST,\"roomNumber\" NULLS LAST,\"bedNumber\" NULLS LAST,\"admittedAt\",\"admissionId\" LIMIT $4 OFFSET $5',
    [organizationId,search,wardId,page.limit,page.offset],
  );
  const rows = result.rows as Array<QueryResultRow & { total: number }>;
  const items=rows.map((row)=>{const item:Record<string,unknown>={...row};delete item.total;return item;});
  return { items, total: rows[0]?.total ?? 0, ...page };
}

export async function listNursingWorkspaceQueues(
  organizationId: string,
  authUserId: string,
  allowed: ReadonlySet<string>,
  limitInput: unknown = 30,
) {
  const { limit } = clampNursingPage(limitInput, 0);
  const result: Record<string, unknown> = {};
  if (allowed.has('nursing_tasks.read')) {
    const tasks = await query(
      'SELECT nt.id,nt.patient_id AS "patientId",nt.encounter_id AS "encounterId",nt.admission_id AS "admissionId",nt.assigned_to_staff_id AS "assignedToStaffId",nt.task_type AS "taskType",nt.description,nt.priority,nt.status,nt.due_at AS "dueAt",nt.created_at AS "createdAt",p.medical_record_number AS "medicalRecordNumber",p.first_name AS "firstName",p.last_name AS "lastName",s.display_name AS "assigneeName" ' +
      'FROM hms.nursing_tasks nt JOIN hms.patients p ON p.id=nt.patient_id AND p.organization_id=$1 LEFT JOIN hms.staff s ON s.id=nt.assigned_to_staff_id AND s.organization_id=$1 ' +
      'WHERE nt.status IN (\'pending\',\'in_progress\') ORDER BY nt.due_at NULLS LAST,nt.created_at,nt.id LIMIT $2',
      [organizationId, limit],
    );
    result.tasks = tasks.rows;
  }
  if (allowed.has('clinical_handovers.read')) {
    result.handovers = await transaction(async (client) => {
      const actor = await findNursingActor(client, organizationId, authUserId);
      const rows = await client.query(
        'SELECT ch.id,ch.patient_id AS "patientId",ch.encounter_id AS "encounterId",ch.admission_id AS "admissionId",ch.handover_type AS "handoverType",ch.handed_over_at AS "handedOverAt",ch.situation,ch.pending_items AS "pendingItems",p.medical_record_number AS "medicalRecordNumber",p.first_name AS "firstName",p.last_name AS "lastName",sender.display_name AS "senderName" ' +
        'FROM hms.clinical_handovers ch JOIN hms.patients p ON p.id=ch.patient_id AND p.organization_id=$1 LEFT JOIN hms.staff sender ON sender.id=ch.from_staff_id AND sender.organization_id=$1 ' +
        'WHERE ch.to_staff_id=$2 AND ch.acknowledged_at IS NULL ORDER BY ch.handed_over_at,ch.id LIMIT $3',
        [organizationId, actor.staffId, limit],
      );
      return rows.rows;
    });
  }
  return result;
}

export async function listNursingStaffChoices(organizationId: string) {
  const result = await query(
    'SELECT s.id,COALESCE(NULLIF(s.display_name,\'\'),concat_ws(\' \',s.professional_title,s.first_name,s.last_name)) AS name ' +
    'FROM hms.staff s WHERE s.organization_id=$1 AND s.termination_date IS NULL ORDER BY name,s.id LIMIT 200',
    [organizationId],
  );
  return { items: result.rows };
}

export async function listNursingPatientSummary(
  organizationId: string,
  patientId: string,
  allowed: ReadonlySet<string>,
  limitInput: unknown = 50,
) {
  const { limit } = clampNursingPage(limitInput, 0);
  const patient = await query(
    'SELECT p.id,p.medical_record_number,p.first_name,p.middle_name,p.last_name,p.preferred_name,p.date_of_birth,p.sex_at_birth ' +
    'FROM hms.patients p WHERE p.id=$1 AND p.organization_id=$2',
    [patientId, organizationId],
  );
  if (!patient.rows[0]) throw new NotFoundError('Patient was not found in this organization.');
  const result: Record<string, unknown> = { patient: patient.rows[0] };
  const sections: Array<{ permission: string; key: string; sql: string }> = [
    {
      permission: 'nursing_assessments.read', key: 'assessments',
      sql: 'SELECT na.id,na.encounter_id,na.admission_id,na.assessment_type,na.assessed_at,na.workflow_status,na.summary,na.fall_risk,na.pressure_injury_risk,na.nutrition_risk,na.mobility_status,na.care_needs ' +
        'FROM hms.nursing_assessments na JOIN hms.patients p ON p.id=na.patient_id WHERE na.patient_id=$1 AND p.organization_id=$2 ORDER BY na.assessed_at DESC,na.id DESC LIMIT $3',
    },
    {
      permission: 'observations.read', key: 'observations',
      sql: 'SELECT o.id,o.encounter_id,o.code_system,o.code,o.name,o.category,o.value_numeric,o.value_text,o.value_boolean,o.value_datetime,o.unit,o.reference_range_low,o.reference_range_high,o.interpretation,o.status,o.observed_at,o.body_site,o.method ' +
        'FROM hms.observations o JOIN hms.patients p ON p.id=o.patient_id WHERE o.patient_id=$1 AND p.organization_id=$2 ORDER BY o.observed_at DESC,o.id DESC LIMIT $3',
    },
    {
      permission: 'care_plans.read', key: 'carePlans',
      sql: 'SELECT cp.id,cp.patient_id,cp.encounter_id,cp.title,cp.description,cp.status,cp.intent,cp.starts_at,cp.ends_at,cp.owner_staff_id,cp.review_due_at,cp.created_at ' +
        'FROM hms.care_plans cp JOIN hms.patients p ON p.id=cp.patient_id WHERE cp.patient_id=$1 AND p.organization_id=$2 ORDER BY cp.starts_at DESC NULLS LAST,cp.created_at DESC LIMIT $3',
    },
    {
      permission: 'care_plan_goals.read', key: 'carePlanGoals',
      sql: 'SELECT g.id,g.care_plan_id,g.description,g.target_value,g.target_date,g.status,g.outcome,g.created_at ' +
        'FROM hms.care_plan_goals g JOIN hms.care_plans cp ON cp.id=g.care_plan_id JOIN hms.patients p ON p.id=cp.patient_id WHERE p.id=$1 AND p.organization_id=$2 ORDER BY g.created_at DESC,g.id DESC LIMIT $3',
    },
    {
      permission: 'care_plans.read', key: 'carePlanInterventions',
      sql: 'SELECT i.id,i.care_plan_id,i.description,i.status,i.assigned_to_staff_id,i.due_at,i.created_at ' +
        'FROM hms.care_plan_interventions i JOIN hms.care_plans cp ON cp.id=i.care_plan_id JOIN hms.patients p ON p.id=cp.patient_id WHERE p.id=$1 AND p.organization_id=$2 ORDER BY i.due_at NULLS LAST,i.created_at DESC,i.id DESC LIMIT $3',
    },
    {
      permission: 'nursing_tasks.read', key: 'tasks',
      sql: 'SELECT nt.id,nt.patient_id,nt.encounter_id,nt.admission_id,nt.assigned_to_staff_id,nt.task_type,nt.description,nt.priority,nt.status,nt.due_at,nt.completed_at,nt.result_note,nt.created_at ' +
        'FROM hms.nursing_tasks nt JOIN hms.patients p ON p.id=nt.patient_id WHERE nt.patient_id=$1 AND p.organization_id=$2 ORDER BY nt.due_at NULLS LAST,nt.created_at DESC,nt.id DESC LIMIT $3',
    },
    {
      permission: 'nursing_tasks.read', key: 'taskEvents',
      sql: 'SELECT ev.id,ev.task_id,ev.event_type,ev.from_status,ev.to_status,ev.previous_assignee_staff_id,ev.next_assignee_staff_id,ev.reason,ev.occurred_at,ev.actor_staff_id ' +
        'FROM hms.nursing_task_events ev JOIN hms.nursing_tasks nt ON nt.id=ev.task_id JOIN hms.patients p ON p.id=nt.patient_id WHERE nt.patient_id=$1 AND p.organization_id=$2 ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT $3',
    },
    {
      permission: 'medication_administrations.read', key: 'medicationAdministrations',
      sql: 'SELECT ma.id,ma.medication_request_id,ma.encounter_id,ma.medication_id,ma.administered_at,ma.scheduled_at,ma.dose_quantity,ma.dose_unit,ma.route,ma.site,ma.status,ma.not_given_reason,ma.note ' +
        'FROM hms.medication_administrations ma JOIN hms.patients p ON p.id=ma.patient_id WHERE ma.patient_id=$1 AND p.organization_id=$2 ORDER BY ma.administered_at DESC,ma.id DESC LIMIT $3',
    },
    {
      permission: 'nursing_notes.read', key: 'notes',
      sql: 'SELECT cn.id,cn.encounter_id,cn.note_type,cn.title,cn.body,cn.status,cn.signed_at,cn.created_at ' +
        'FROM hms.clinical_notes cn JOIN hms.patients p ON p.id=cn.patient_id WHERE cn.patient_id=$1 AND p.organization_id=$2 AND cn.note_type LIKE \'nursing%\' ORDER BY cn.created_at DESC,cn.id DESC LIMIT $3',
    },
    {
      permission: 'clinical_handovers.read', key: 'handovers',
      sql: 'SELECT ch.id,ch.encounter_id,ch.admission_id,ch.handover_type,ch.handed_over_at,ch.situation,ch.background,ch.assessment,ch.recommendation,ch.pending_items,ch.acknowledged_at ' +
        'FROM hms.clinical_handovers ch JOIN hms.patients p ON p.id=ch.patient_id WHERE ch.patient_id=$1 AND p.organization_id=$2 ORDER BY ch.handed_over_at DESC,ch.id DESC LIMIT $3',
    },
    {
      permission: 'intake_output.read', key: 'intakeOutput',
      sql: 'SELECT f.id,f.admission_id,COALESCE((c.replacement_state->>\'flowType\'),f.flow_type) AS flow_type,' +
        'COALESCE((c.replacement_state->>\'category\'),f.category) AS category,' +
        'COALESCE((c.replacement_state->>\'amount\')::numeric,f.amount) AS amount,' +
        'COALESCE((c.replacement_state->>\'unit\'),f.unit) AS unit,' +
        'COALESCE((c.replacement_state->>\'recordedAt\')::timestamptz,f.recorded_at) AS recorded_at,' +
        'COALESCE((c.replacement_state->>\'note\'),f.note) AS note,c.correction_reason ' +
        'FROM hms.nursing_fluid_entries f JOIN hms.patients p ON p.id=f.patient_id ' +
        'LEFT JOIN LATERAL (SELECT replacement_state,correction_reason FROM hms.nursing_fluid_entry_revisions fr WHERE fr.entry_id=f.id ORDER BY fr.version_number DESC LIMIT 1) c ON true ' +
        'WHERE f.patient_id=$1 AND f.organization_id=$2 AND p.organization_id=$2 ORDER BY recorded_at DESC,f.id DESC LIMIT $3',
    },
    {
      permission: 'wounds.read', key: 'wounds',
      sql: 'SELECT wr.id,wr.admission_id,wr.wound_identifier,wr.location,wr.assessment,wr.dimensions,wr.appearance,wr.dressing_intervention,wr.status,wr.assessed_at ' +
        'FROM hms.nursing_wound_records wr JOIN hms.patients p ON p.id=wr.patient_id WHERE wr.patient_id=$1 AND wr.organization_id=$2 AND p.organization_id=$2 ORDER BY wr.assessed_at DESC,wr.id DESC LIMIT $3',
    },
    {
      permission: 'allergies.read', key: 'allergies',
      sql: 'SELECT al.id,al.substance_name,al.allergy_type,al.clinical_status,al.verification_status,al.criticality,al.reaction_summary,al.recorded_at ' +
        'FROM hms.allergies al JOIN hms.patients p ON p.id=al.patient_id WHERE al.patient_id=$1 AND p.organization_id=$2 ORDER BY al.recorded_at DESC,al.id DESC LIMIT $3',
    },
    {
      permission: 'medication_requests.read', key: 'medicationRequests',
      sql: 'SELECT mr.id,mr.encounter_id,mr.medication_id,mr.status,mr.dose_text,mr.dose_quantity,mr.dose_unit,mr.route,mr.frequency_text,mr.frequency_per_day,mr.start_at,mr.end_at,mr.as_needed,mr.authored_at,m.generic_name AS medication_name,m.strength ' +
        'FROM hms.medication_requests mr JOIN hms.patients p ON p.id=mr.patient_id JOIN hms.medications m ON m.id=mr.medication_id AND m.organization_id=$2 WHERE mr.patient_id=$1 AND p.organization_id=$2 ORDER BY mr.authored_at DESC,mr.id DESC LIMIT $3',
    },
  ];
  await Promise.all(sections.filter((section) => allowed.has(section.permission)).map(async (section) => {
    const rows = await query(section.sql, [patientId, organizationId, limit]);
    result[section.key] = rows.rows;
  }));
  return result;
}

export function validateNursingTaskStatus(value: unknown) {
  return parseNursingInput(z.enum(['pending','in_progress','completed','cancelled']), value, 'task status');
}
