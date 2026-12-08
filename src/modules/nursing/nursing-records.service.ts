import type { PoolClient } from 'pg';
import { z } from 'zod';
import { transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { createObservationSchema, updateObservationSchema } from '@/modules/observations/observation.validation';
import { createCarePlanSchema } from '@/modules/care-plans/care-plan.validation';
import { createMedicationAdministrationSchema, updateMedicationAdministrationSchema, medicationAdministrationStatusSchema } from '@/modules/medication-administrations/medication-administration.validation';
import {
  findNursingActor, parseNursingInput, requireNursingPatientEncounter, requireNursingStaff,
  writeNursingAudit, type NursingRequestMeta,
} from './nursing-workflow.service';

const uuid = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const dateTime = z.string().datetime({ offset: true });

const observationCorrection = z.object({
  reason: text(2000),
  changes: z.record(z.string(), z.unknown()),
}).strict();

const goalInput = z.object({
  carePlanId: uuid, description: text(2000), targetValue: optionalText(255),
  targetDate: z.string().date().nullable().optional(),
}).strict();
const goalCorrectionInput = z.object({
  reason: text(2000),
  changes: z.object({
    description: text(2000).optional(),
    targetValue: optionalText(255),
    targetDate: z.string().date().nullable().optional(),
    status: z.enum(['active','completed','cancelled']).optional(),
    outcome: optionalText(2000),
  }).strict().refine((changes)=>Object.keys(changes).length>0,'At least one goal field is required.'),
}).strict();

const interventionInput = z.object({
  carePlanId: uuid, description: text(2000), assignedToStaffId: uuid.nullable().optional(),
  dueAt: dateTime.nullable().optional(),
}).strict();

const planActionInput = z.object({
  action: z.enum(['activate', 'complete', 'discontinue', 'revise']),
  reason: optionalText(2000), title: optionalText(255), description: optionalText(2000),
  reviewDueAt: dateTime.nullable().optional(), ownerStaffId: uuid.nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.action === 'revise' && !value.title && !value.description && value.reviewDueAt === undefined && value.ownerStaffId === undefined) {
    context.addIssue({ code: 'custom', path: ['action'], message: 'Provide at least one plan change to revise the plan.' });
  }
});

const medicationInput = z.object({
  medicationRequestId: uuid.nullable().optional(),
  patientId: uuid,
  encounterId: uuid,
  medicationId: uuid,
  scheduledAt: dateTime.nullable().optional(),
  administeredAt: dateTime.nullable().optional(),
  doseQuantity: z.number().finite().positive().nullable().optional(),
  doseUnit: optionalText(100),
  route: optionalText(100),
  site: optionalText(200),
  status: medicationAdministrationStatusSchema.default('completed'),
  notGivenReason: optionalText(2000),
  note: optionalText(4000),
}).superRefine((value, context) => {
  if (value.medicationRequestId && !value.scheduledAt) {
    context.addIssue({ code: 'custom', path: ['scheduledAt'], message: 'A scheduled dose time is required when administration is linked to an order.' });
  }
  if (['not_given', 'held', 'refused', 'cancelled'].includes(value.status) && !value.notGivenReason) {
    context.addIssue({ code: 'custom', path: ['notGivenReason'], message: 'A reason is required for a dose that was not administered.' });
  }
  if (['completed', 'partial'].includes(value.status) && value.doseQuantity == null) {
    context.addIssue({ code: 'custom', path: ['doseQuantity'], message: 'Record the administered dose.' });
  }
});

const administrationCorrection = z.object({
  reason: text(2000),
  changes: z.object({
    administeredAt: dateTime.nullable().optional(),
    doseQuantity: z.number().finite().positive().nullable().optional(),
    doseUnit: optionalText(100),
    route: optionalText(100),
    site: optionalText(200),
    status: medicationAdministrationStatusSchema.optional(),
    notGivenReason: optionalText(2000),
    note: optionalText(4000),
  }).strict().refine((changes) => Object.keys(changes).length > 0, 'At least one correction field is required.'),
}).strict();

async function requirePlan(client: PoolClient, organizationId: string, carePlanId: string, lock = false) {
  const result = await client.query(
    'SELECT cp.* FROM hms.care_plans cp JOIN hms.patients p ON p.id=cp.patient_id WHERE cp.id=$1 AND p.organization_id=$2' +
    (lock ? ' FOR UPDATE OF cp' : ''),
    [carePlanId, organizationId],
  );
  const plan = result.rows[0];
  if (!plan) throw new NotFoundError('Care plan was not found in this organization.');
  return plan;
}

function sqlErrorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
}

export async function createNursingObservation(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    const source = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
    const parsed = createObservationSchema.safeParse({ ...source, recordedBy: actor.staffId });
    if (!parsed.success) throw new ValidationError('Invalid observation.', parsed.error.issues);
    const data = parsed.data;
    await requireNursingPatientEncounter(client, organizationId, data.patientId, data.encounterId, null);
    if (data.requestedServiceId) {
      const service = await client.query(
        'SELECT sr.id FROM hms.service_requests sr JOIN hms.patients p ON p.id=sr.patient_id JOIN hms.facilities f ON f.id=sr.facility_id ' +
        'WHERE sr.id=$1 AND sr.patient_id=$2 AND p.organization_id=$3 AND f.organization_id=$3 AND (sr.encounter_id IS NULL OR sr.encounter_id=$4) LIMIT 1',
        [data.requestedServiceId,data.patientId,organizationId,data.encounterId??null],
      );
      if (!service.rows[0]) throw new NotFoundError('The observation service request was not found for this patient and organization.');
    }
    const result = await client.query(
      'INSERT INTO hms.observations (patient_id,encounter_id,requested_service_id,code_system,code,name,category,value_numeric,value_text,value_boolean,value_datetime,unit,reference_range_low,reference_range_high,interpretation,status,observed_at,recorded_by,body_site,method,note,metadata) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,COALESCE($17::timestamptz,now()),$18,$19,$20,$21,$22) RETURNING *',
      [data.patientId,data.encounterId ?? null,data.requestedServiceId ?? null,data.codeSystem ?? null,data.code ?? null,
        data.name,data.category ?? null,data.valueNumeric ?? null,data.valueText ?? null,data.valueBoolean ?? null,
        data.valueDatetime ?? null,data.unit ?? null,data.referenceRangeLow ?? null,data.referenceRangeHigh ?? null,
        data.interpretation ?? null,data.status,data.observedAt ?? null,actor.staffId,data.bodySite ?? null,data.method ?? null,
        data.note ?? null,data.metadata ?? {}],
    );
    const row = result.rows[0];
    await writeNursingAudit(client, organizationId, authUserId, 'OBSERVATION_RECORDED', 'observations', row.id, {
      patientId: row.patient_id, encounterId: row.encounter_id ?? undefined,
      newValues: { code: row.code, category: row.category, status: row.status },
    }, meta);
    return row;
  });
}

const observationColumns: Record<string, string> = {
  codeSystem: 'code_system', code: 'code', name: 'name', category: 'category',
  valueNumeric: 'value_numeric', valueText: 'value_text', valueBoolean: 'value_boolean',
  valueDatetime: 'value_datetime', unit: 'unit', referenceRangeLow: 'reference_range_low',
  referenceRangeHigh: 'reference_range_high', interpretation: 'interpretation',
  observedAt: 'observed_at', bodySite: 'body_site', method: 'method', note: 'note', metadata: 'metadata',
};

export async function correctNursingObservation(organizationId: string, authUserId: string, observationId: string, input: unknown, meta?: NursingRequestMeta) {
  const request = parseNursingInput(observationCorrection, input, 'observation correction');
  const patch = typeof request.changes === 'object' && request.changes !== null ? request.changes : {};
  if (Object.prototype.hasOwnProperty.call(patch, 'status')) throw new ValidationError('Observation status is controlled by the correction workflow.');
  return transaction(async (client) => {
    const actor = await findNursingActor(client, organizationId, authUserId);
    const locked = await client.query(
      'SELECT o.* FROM hms.observations o JOIN hms.patients p ON p.id=o.patient_id WHERE o.id=$1 AND p.organization_id=$2 FOR UPDATE OF o',
      [observationId,organizationId],
    );
    const old = locked.rows[0];
    if (!old) throw new NotFoundError('Observation was not found.');
    const parsed = updateObservationSchema.safeParse({ ...patch, recordedBy: actor.staffId });
    if (!parsed.success) throw new ValidationError('Invalid observation correction.', parsed.error.issues);
    const changes = Object.entries(parsed.data).filter(([key, value]) => key !== 'recordedBy' && value !== undefined);
    if (changes.length === 0) throw new ValidationError('At least one observation value must be corrected.');
    const version = await client.query<{ next_version: number }>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.nursing_observation_revisions WHERE observation_id=$1',
      [observationId],
    );
    await client.query(
      'INSERT INTO hms.nursing_observation_revisions (observation_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [observationId,version.rows[0].next_version,JSON.stringify(old),request.reason,actor.appUserId,actor.staffId],
    );
    const values: unknown[] = [observationId,organizationId];
    const sets = changes.map(([key, value]) => {
      const column = observationColumns[key];
      if (!column) return '';
      values.push(value);
      return column + '=$' + values.length + (key === 'metadata' ? '::jsonb' : '');
    }).filter(Boolean);
    sets.push("status='amended'");
    const result = await client.query(
      'UPDATE hms.observations o SET ' + sets.join(',') +
      ' FROM hms.patients p WHERE o.id=$1 AND o.patient_id=p.id AND p.organization_id=$2 RETURNING o.*',
      values,
    );
    const next = result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'OBSERVATION_CORRECTED','observations',observationId,{
      patientId:old.patient_id,encounterId:old.encounter_id ?? undefined,
      oldValues:{status:old.status},newValues:{status:'amended',version:version.rows[0].next_version},reason:request.reason,
    },meta);
    return next;
  });
}

export async function createNursingCarePlan(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta, forceNursingIntent = false) {
  return transaction(async (client) => {
    const actor = await findNursingActor(client,organizationId,authUserId);
    const source = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
    const parsed = createCarePlanSchema.safeParse({
      ...source,
      ...(forceNursingIntent ? { intent: 'nursing' } : {}),
      authorStaffId: actor.staffId,
    });
    if (!parsed.success) throw new ValidationError(parsed.error.issues.find((issue) => issue.path[0] === 'title')?.message ?? 'Invalid care plan.',parsed.error.issues);
    const data = parsed.data;
    if (!['draft','active'].includes(data.status)) throw new ValidationError('A care plan must start as draft or active.');
    await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,null);
    await requireNursingStaff(client,organizationId,actor.staffId);
    const result = await client.query(
      'INSERT INTO hms.care_plans (patient_id,encounter_id,title,description,status,intent,starts_at,ends_at,author_staff_id,owner_staff_id,metadata) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
      [data.patientId,data.encounterId ?? null,data.title,data.description ?? null,data.status,data.intent ?? null,
        data.startsAt ?? null,data.endsAt ?? null,actor.staffId,actor.staffId,data.metadata ?? {}],
    );
    const plan = result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_CARE_PLAN_CREATED','care_plans',plan.id,{
      patientId:plan.patient_id,encounterId:plan.encounter_id ?? undefined,newValues:{status:plan.status},
    },meta);
    return plan;
  });
}

export async function createNursingCarePlanGoal(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(goalInput,input,'care plan goal');
  return transaction(async (client) => {
    const actor = await findNursingActor(client,organizationId,authUserId);
    const plan = await requirePlan(client,organizationId,data.carePlanId,true);
    if (['completed','discontinued'].includes(plan.status)) throw new ConflictError('A completed or discontinued care plan cannot accept new goals.');
    const result = await client.query(
      'INSERT INTO hms.care_plan_goals (care_plan_id,description,target_value,target_date,status,created_by_user_id,created_by_staff_id) VALUES ($1,$2,$3,$4,\'active\',$5,$6) RETURNING *',
      [data.carePlanId,data.description,data.targetValue ?? null,data.targetDate ?? null,actor.appUserId,actor.staffId],
    );
    const goal = result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_CARE_PLAN_GOAL_CREATED','care_plan_goals',goal.id,{
      patientId:plan.patient_id,encounterId:plan.encounter_id ?? undefined,newValues:{status:goal.status},
    },meta);
    return goal;
  });
}

export async function createNursingCarePlanIntervention(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(interventionInput,input,'care plan intervention');
  return transaction(async (client) => {
    const actor = await findNursingActor(client,organizationId,authUserId);
    const plan = await requirePlan(client,organizationId,data.carePlanId,true);
    if (['completed','discontinued'].includes(plan.status)) throw new ConflictError('A completed or discontinued care plan cannot accept interventions.');
    await requireNursingStaff(client,organizationId,data.assignedToStaffId);
    const result = await client.query(
      'INSERT INTO hms.care_plan_interventions (care_plan_id,description,assigned_to_staff_id,due_at,created_by_user_id,created_by_staff_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [data.carePlanId,data.description,data.assignedToStaffId ?? actor.staffId,data.dueAt ?? null,actor.appUserId,actor.staffId],
    );
    const intervention = result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_CARE_PLAN_INTERVENTION_CREATED','care_plan_interventions',intervention.id,{
      patientId:plan.patient_id,encounterId:plan.encounter_id ?? undefined,newValues:{status:intervention.status},
    },meta);
    return intervention;
  });
}

export async function actOnNursingCarePlan(organizationId: string, authUserId: string, carePlanId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(planActionInput,input,'care plan action');
  return transaction(async (client) => {
    const actor = await findNursingActor(client,organizationId,authUserId);
    const old = await requirePlan(client,organizationId,carePlanId,true);
    if (!['draft','active','completed','discontinued'].includes(old.status)) {
      throw new ConflictError('Care plan has an unrecognized status and cannot be changed until it is reviewed.');
    }
    const nextStatus = data.action === 'activate' ? 'active' : data.action === 'complete' ? 'completed' : data.action === 'discontinue' ? 'discontinued' : old.status;
    if (['completed','discontinued'].includes(old.status) && data.action !== 'revise') {
      throw new ConflictError('A completed or discontinued care plan is terminal.');
    }
    if (data.action === 'revise' && !data.reason) throw new ValidationError('A reason is required to revise a care plan.');
    if ((data.action === 'complete' || data.action === 'discontinue') && !data.reason) {
      throw new ValidationError('A reason is required to complete or discontinue a care plan.');
    }
    const nextVersion = await client.query<{ next_version: number }>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.care_plan_revisions WHERE care_plan_id=$1',[carePlanId],
    );
    await client.query(
      'INSERT INTO hms.care_plan_revisions (care_plan_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [carePlanId,nextVersion.rows[0].next_version,JSON.stringify(old),data.reason ?? ('care plan ' + data.action),actor.appUserId,actor.staffId],
    );
    const updated = await client.query(
      'UPDATE hms.care_plans cp SET status=$3,title=COALESCE($4,cp.title),description=COALESCE($5,cp.description),review_due_at=COALESCE($6,cp.review_due_at),owner_staff_id=COALESCE($7,cp.owner_staff_id) ' +
      'FROM hms.patients p WHERE cp.id=$1 AND cp.patient_id=p.id AND p.organization_id=$2 RETURNING cp.*',
      [carePlanId,organizationId,nextStatus,data.title ?? null,data.description ?? null,data.reviewDueAt ?? null,data.ownerStaffId ?? null],
    );
    const next = updated.rows[0];
    if (!next) throw new NotFoundError('Care plan was not found.');
    if (data.ownerStaffId) await requireNursingStaff(client,organizationId,data.ownerStaffId);
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_CARE_PLAN_' + data.action.toUpperCase(),'care_plans',carePlanId,{
      patientId:old.patient_id,encounterId:old.encounter_id ?? undefined,oldValues:{status:old.status},newValues:{status:next.status,version:nextVersion.rows[0].next_version},reason:data.reason ?? undefined,
    },meta);
    return next;
  });
}

export async function correctNursingCarePlanGoal(organizationId:string,authUserId:string,goalId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(goalCorrectionInput,input,'care plan goal correction');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT g.*,cp.patient_id,cp.encounter_id FROM hms.care_plan_goals g JOIN hms.care_plans cp ON cp.id=g.care_plan_id JOIN hms.patients p ON p.id=cp.patient_id WHERE g.id=$1 AND p.organization_id=$2 FOR UPDATE OF g',
      [goalId,organizationId],
    );
    const old=locked.rows[0];if(!old)throw new NotFoundError('Care plan goal was not found.');
    const version=await client.query<{next_version:number}>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.care_plan_goal_revisions WHERE goal_id=$1',[goalId],
    );
    await client.query(
      'INSERT INTO hms.care_plan_goal_revisions (goal_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [goalId,version.rows[0].next_version,JSON.stringify(old),data.reason,actor.appUserId,actor.staffId],
    );
    const columns:Record<string,string>={description:'description',targetValue:'target_value',targetDate:'target_date',status:'status',outcome:'outcome'};
    const values:unknown[]=[goalId,organizationId];
    const sets=Object.entries(data.changes).filter(([,value])=>value!==undefined).map(([key,value])=>{
      const column=columns[key];if(!column)return '';values.push(value);return column+'=$'+values.length;
    }).filter(Boolean);
    const result=await client.query(
      'UPDATE hms.care_plan_goals g SET '+sets.join(',')+' FROM hms.care_plans cp JOIN hms.patients p ON p.id=cp.patient_id '+
      'WHERE g.id=$1 AND cp.id=g.care_plan_id AND p.organization_id=$2 RETURNING g.*',
      values,
    );
    const next=result.rows[0];if(!next)throw new NotFoundError('Care plan goal was not found.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_CARE_PLAN_GOAL_CORRECTED','care_plan_goals',goalId,{
      patientId:old.patient_id,encounterId:old.encounter_id??undefined,oldValues:{status:old.status},
      newValues:{status:next.status,version:version.rows[0].next_version},reason:data.reason,
    },meta);
    return next;
  });
}

export async function recordNursingMedicationAdministration(organizationId: string, authUserId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(medicationInput,input,'medication administration');
  try {
    return await transaction(async (client) => {
      const actor = await findNursingActor(client,organizationId,authUserId);
      await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,null);
      const medication = await client.query(
        'SELECT m.id FROM hms.medications m WHERE m.id=$1 AND m.organization_id=$2 AND m.active=true LIMIT 1',
        [data.medicationId,organizationId],
      );
      if (!medication.rows[0]) throw new NotFoundError('Medication was not found in this organization.');
      if (data.medicationRequestId) {
        const related = await client.query(
          'SELECT mr.id FROM hms.medication_requests mr ' +
          'JOIN hms.patients p ON p.id=mr.patient_id AND p.organization_id=$1 ' +
          'JOIN hms.medications m ON m.id=mr.medication_id AND m.organization_id=$1 ' +
          'LEFT JOIN hms.encounters e ON e.id=mr.encounter_id ' +
          'LEFT JOIN hms.facilities f ON f.id=e.facility_id ' +
          'WHERE mr.id=$2 AND mr.patient_id=$3 AND mr.medication_id=$4 AND mr.status=\'active\' ' +
          'AND (mr.encounter_id IS NULL OR (mr.encounter_id=$5 AND e.patient_id=$3 AND f.organization_id=$1)) ' +
          'AND (mr.start_at IS NULL OR $6::timestamptz >= mr.start_at) AND (mr.end_at IS NULL OR $6::timestamptz <= mr.end_at) LIMIT 1',
          [organizationId,data.medicationRequestId,data.patientId,data.medicationId,data.encounterId,data.scheduledAt],
        );
        if (!related.rows[0]) throw new NotFoundError('An active medication request for this patient, encounter, medication, and organization was not found.');
      }
      const checked = createMedicationAdministrationSchema.safeParse({
        ...data, administeredByStaffId: actor.staffId,
      });
      if (!checked.success) throw new ValidationError('Invalid medication administration.',checked.error.issues);
      const values = checked.data;
      if (values.status === 'completed' || values.status === 'partial') {
        if (data.scheduledAt && values.administeredAt && Date.parse(values.administeredAt) < Date.parse(data.scheduledAt)) {
          throw new ValidationError('Administration time cannot precede the scheduled dose time.');
        }
        if (values.administeredAt && Date.parse(values.administeredAt) > Date.now()) {
          throw new ValidationError('Administration time cannot be in the future.');
        }
      }
      const result = await client.query(
        'INSERT INTO hms.medication_administrations (medication_request_id,patient_id,encounter_id,medication_id,administered_by_staff_id,administered_at,scheduled_at,dose_quantity,dose_unit,route,site,status,not_given_reason,note) ' +
        'VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz,now()),$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *',
        [values.medicationRequestId ?? null,values.patientId,values.encounterId,values.medicationId,actor.staffId,
          values.administeredAt ?? null,data.scheduledAt ?? null,values.doseQuantity ?? null,values.doseUnit ?? null,
          values.route ?? null,values.site ?? null,values.status,values.notGivenReason ?? null,values.note ?? null],
      );
      const row = result.rows[0];
      await writeNursingAudit(client,organizationId,authUserId,'NURSING_MEDICATION_' + row.status.toUpperCase(),'medication_administrations',row.id,{
        patientId:row.patient_id,encounterId:row.encounter_id,newValues:{status:row.status,medicationRequestId:row.medication_request_id,scheduledAt:row.scheduled_at},
      },meta);
      return row;
    });
  } catch (error) {
    if (sqlErrorCode(error) === '23505') throw new ConflictError('This scheduled medication dose already has an administration record.');
    throw error;
  }
}

export async function correctNursingMedicationAdministration(organizationId: string, authUserId: string, administrationId: string, input: unknown, meta?: NursingRequestMeta) {
  const data = parseNursingInput(administrationCorrection,input,'medication administration correction');
  try {
  return await transaction(async (client) => {
    const actor = await findNursingActor(client,organizationId,authUserId);
    const locked = await client.query(
      'SELECT ma.* FROM hms.medication_administrations ma JOIN hms.patients p ON p.id=ma.patient_id WHERE ma.id=$1 AND p.organization_id=$2 FOR UPDATE OF ma',
      [administrationId,organizationId],
    );
    const old = locked.rows[0];
    if (!old) throw new NotFoundError('Medication administration was not found.');
    const resultingStatus = data.changes.status ?? old.status;
    const resultingQuantity = data.changes.doseQuantity === undefined
      ? old.dose_quantity == null ? null : Number(old.dose_quantity)
      : data.changes.doseQuantity;
    const resultingReason = data.changes.notGivenReason === undefined ? old.not_given_reason : data.changes.notGivenReason;
    const lifecycle = updateMedicationAdministrationSchema.safeParse({
      status: resultingStatus,
      doseQuantity: resultingQuantity,
      notGivenReason: resultingReason,
    });
    if (!lifecycle.success) throw new ValidationError('The corrected administration status, dose, and reason are inconsistent.',lifecycle.error.issues);
    if ((resultingStatus === 'completed' || resultingStatus === 'partial') && resultingQuantity == null) {
      throw new ValidationError('A positive administered dose is required for this status.');
    }
    const resultingAdministeredAt = data.changes.administeredAt ?? old.administered_at;
    if (resultingStatus === 'completed' || resultingStatus === 'partial') {
      if (old.scheduled_at && resultingAdministeredAt && new Date(resultingAdministeredAt).valueOf() < new Date(old.scheduled_at).valueOf()) {
        throw new ValidationError('Administration time cannot precede the scheduled dose time.');
      }
      if (resultingAdministeredAt && new Date(resultingAdministeredAt).valueOf() > Date.now()) {
        throw new ValidationError('Administration time cannot be in the future.');
      }
    }
    if (resultingStatus !== 'cancelled' && old.medication_request_id && old.scheduled_at) {
      const duplicate = await client.query(
        'SELECT id FROM hms.medication_administrations WHERE medication_request_id=$1 AND scheduled_at=$2 AND id<>$3 AND status<>\'cancelled\' LIMIT 1',
        [old.medication_request_id,old.scheduled_at,administrationId],
      );
      if (duplicate.rows[0]) throw new ConflictError('Another administration already occupies this scheduled dose.');
    }
    const version = await client.query<{ next_version: number }>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.medication_administration_revisions WHERE medication_administration_id=$1',
      [administrationId],
    );
    await client.query(
      'INSERT INTO hms.medication_administration_revisions (medication_administration_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [administrationId,version.rows[0].next_version,JSON.stringify(old),data.reason,actor.appUserId,actor.staffId],
    );
    const map: Record<string,string> = {
      administeredAt:'administered_at',doseQuantity:'dose_quantity',doseUnit:'dose_unit',
      route:'route',site:'site',status:'status',notGivenReason:'not_given_reason',note:'note',
    };
    const values: unknown[] = [administrationId,organizationId];
    const sets = Object.entries(data.changes).filter(([,value])=>value!==undefined).map(([key,value])=>{
      const column=map[key]; if(!column)return ''; values.push(value); return column+'=$'+values.length;
    }).filter(Boolean);
    const result = await client.query(
      'UPDATE hms.medication_administrations ma SET '+sets.join(',')+
      ' FROM hms.patients p WHERE ma.id=$1 AND ma.patient_id=p.id AND p.organization_id=$2 RETURNING ma.*',
      values,
    );
    const next=result.rows[0];
    if(!next)throw new NotFoundError('Medication administration was not found.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_MEDICATION_CORRECTED','medication_administrations',administrationId,{
      patientId:old.patient_id,encounterId:old.encounter_id,oldValues:{status:old.status},newValues:{status:next.status,version:version.rows[0].next_version},reason:data.reason,
    },meta);
    return next;
  });
  } catch (error) {
    if (sqlErrorCode(error) === '23505') throw new ConflictError('This scheduled medication dose already has an administration record.');
    throw error;
  }
}

export function validNursingMedicationStatus(value: unknown) {
  return parseNursingInput(medicationAdministrationStatusSchema,value,'medication status');
}
