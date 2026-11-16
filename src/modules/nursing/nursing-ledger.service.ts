import { z } from 'zod';
import { transaction, query } from '@/lib/database';
import { NotFoundError, ValidationError } from '@/lib/errors';
import {
  findNursingActor, parseNursingInput, requireNursingPatientEncounter,
  writeNursingAudit, type NursingRequestMeta,
} from './nursing-workflow.service';
import { isValidFluidEntry, clampNursingPage } from './nursing-workflow.rules.mjs';

const uuid = z.uuid();
const shortText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const dateTime = z.string().datetime({ offset: true });

const fluidInput = z.object({
  patientId: uuid, encounterId: uuid, admissionId: uuid,
  flowType: z.enum(['intake','output']),
  category: z.enum(['oral','iv','enteral','urine','drain','other']),
  amount: z.number().finite().nonnegative(), unit: shortText(40),
  recordedAt: dateTime, note: optionalText(2000),
}).strict().superRefine((value, context) => {
  if (!isValidFluidEntry(value.flowType,value.category,value.amount)) {
    context.addIssue({code:'custom',path:['category'],message:'The category does not match the intake/output type.'});
  }
});

const fluidCorrection = z.object({
  reason: shortText(2000),
  replacement: z.object({
    flowType: z.enum(['intake','output']),
    category: z.enum(['oral','iv','enteral','urine','drain','other']),
    amount: z.number().finite().nonnegative(), unit: shortText(40),
    recordedAt: dateTime, note: optionalText(2000),
  }).strict(),
}).strict().superRefine((value, context) => {
  if (!isValidFluidEntry(value.replacement.flowType,value.replacement.category,value.replacement.amount)) {
    context.addIssue({code:'custom',path:['replacement','category'],message:'The category does not match the intake/output type.'});
  }
});

const woundInput = z.object({
  patientId: uuid, encounterId: uuid, admissionId: uuid.nullable().optional(),
  woundIdentifier: shortText(100), location: shortText(200),
  assessment: optionalText(4000),
  dimensions: z.object({
    length:z.number().finite().nonnegative().optional(),width:z.number().finite().nonnegative().optional(),
    depth:z.number().finite().nonnegative().optional(),unit:shortText(20).optional(),
  }).strict().nullable().optional(),
  appearance: optionalText(2000), dressingIntervention: optionalText(2000),
  status:z.enum(['active','healing','resolved']).default('active'),assessedAt:dateTime.nullable().optional(),
}).strict();

const woundCorrection = z.object({
  reason: shortText(2000),
  changes: z.object({
    location: shortText(200).optional(), assessment: optionalText(4000),
    dimensions: z.object({
      length:z.number().finite().nonnegative().optional(),width:z.number().finite().nonnegative().optional(),
      depth:z.number().finite().nonnegative().optional(),unit:shortText(20).optional(),
    }).strict().nullable().optional(),
    appearance:optionalText(2000),dressingIntervention:optionalText(2000),status:z.enum(['active','healing','resolved']).optional(),
  }).strict().refine((changes)=>Object.keys(changes).length>0,'At least one correction field is required.'),
}).strict();

export async function recordNursingFluidEntry(organizationId:string,authUserId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(fluidInput,input,'intake/output entry');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,data.admissionId,true,true);
    const result=await client.query(
      'INSERT INTO hms.nursing_fluid_entries (organization_id,patient_id,encounter_id,admission_id,flow_type,category,amount,unit,recorded_at,recorded_by_user_id,recorded_by_staff_id,note) '+
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',
      [organizationId,data.patientId,data.encounterId,data.admissionId,data.flowType,data.category,data.amount,data.unit,data.recordedAt,actor.appUserId,actor.staffId,data.note??null],
    );
    const entry=result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,data.flowType.toUpperCase()+'_RECORDED','nursing_fluid_entries',entry.id,{
      patientId:entry.patient_id,encounterId:entry.encounter_id,newValues:{flowType:entry.flow_type,category:entry.category,unit:entry.unit},
    },meta);
    return entry;
  });
}

export async function listNursingFluidEntries(
  organizationId:string,patientId:string,
  filters:{admissionId?:string|null;from?:string|null;to?:string|null;limit?:unknown;offset?:unknown}={},
) {
  const page=clampNursingPage(filters.limit??50,filters.offset??0);
  const from=filters.from??null,to=filters.to??null,admission=filters.admissionId??null;
  if(from && Number.isNaN(Date.parse(from)))throw new ValidationError('Invalid from date.');
  if(to && Number.isNaN(Date.parse(to)))throw new ValidationError('Invalid to date.');
  if(from && to && Date.parse(from)>Date.parse(to))throw new ValidationError('The from date must precede the to date.');
  const values=[organizationId,patientId,admission,from,to,page.limit,page.offset];
  const result=await query(
    'WITH effective AS ('+
    'SELECT f.id,f.patient_id,f.encounter_id,f.admission_id,f.flow_type,f.category,f.amount,f.unit,f.recorded_at,f.note,'+
    'r.replacement_state,r.correction_reason,COALESCE((r.replacement_state->>\'amount\')::numeric,f.amount) AS effective_amount,'+
    'COALESCE(r.replacement_state->>\'flowType\',f.flow_type) AS effective_flow_type,'+
    'COALESCE(r.replacement_state->>\'category\',f.category) AS effective_category,'+
    'COALESCE(r.replacement_state->>\'unit\',f.unit) AS effective_unit,'+
    'COALESCE((r.replacement_state->>\'recordedAt\')::timestamptz,f.recorded_at) AS effective_recorded_at '+
    'FROM hms.nursing_fluid_entries f JOIN hms.patients p ON p.id=f.patient_id AND p.organization_id=$1 '+
    'LEFT JOIN LATERAL (SELECT replacement_state,correction_reason FROM hms.nursing_fluid_entry_revisions fr WHERE fr.entry_id=f.id ORDER BY fr.version_number DESC LIMIT 1) r ON true '+
    'WHERE f.organization_id=$1 AND f.patient_id=$2 AND ($3::uuid IS NULL OR f.admission_id=$3)) '+
    'SELECT effective.*,sum(CASE WHEN effective_flow_type=\'intake\' THEN effective_amount ELSE 0 END) OVER() AS intake_total,'+
    'sum(CASE WHEN effective_flow_type=\'output\' THEN effective_amount ELSE 0 END) OVER() AS output_total '+
    'FROM effective WHERE ($4::timestamptz IS NULL OR effective_recorded_at >= $4) AND ($5::timestamptz IS NULL OR effective_recorded_at <= $5) ORDER BY effective_recorded_at DESC,id DESC LIMIT $6 OFFSET $7',
    values,
  );
  const rows=result.rows as Array<Record<string,unknown>&{intake_total?:string|number;output_total?:string|number}>;
  const intake=Number(rows[0]?.intake_total??0),output=Number(rows[0]?.output_total??0);
  const items=rows.map((row)=>{const entry={...row};delete entry.intake_total;delete entry.output_total;return entry;});
  return {items,summary:{intake,output,balance:intake-output},...page};
}

export async function correctNursingFluidEntry(organizationId:string,authUserId:string,entryId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(fluidCorrection,input,'intake/output correction');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT f.* FROM hms.nursing_fluid_entries f JOIN hms.patients p ON p.id=f.patient_id WHERE f.id=$1 AND f.organization_id=$2 AND p.organization_id=$2 FOR UPDATE OF f',
      [entryId,organizationId],
    );
    const old=locked.rows[0];if(!old)throw new NotFoundError('Intake/output entry was not found.');
    const version=await client.query<{next_version:number}>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.nursing_fluid_entry_revisions WHERE entry_id=$1',[entryId],
    );
    await client.query(
      'INSERT INTO hms.nursing_fluid_entry_revisions (entry_id,version_number,replacement_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [entryId,version.rows[0].next_version,JSON.stringify(data.replacement),data.reason,actor.appUserId,actor.staffId],
    );
    await writeNursingAudit(client,organizationId,authUserId,old.flow_type.toUpperCase()+'_CORRECTED','nursing_fluid_entries',entryId,{
      patientId:old.patient_id,encounterId:old.encounter_id,oldValues:{flowType:old.flow_type,category:old.category,unit:old.unit},
      newValues:{flowType:data.replacement.flowType,category:data.replacement.category,unit:data.replacement.unit,version:version.rows[0].next_version},reason:data.reason,
    },meta);
    return {id:entryId,version:version.rows[0].next_version};
  });
}

export async function recordNursingWound(organizationId:string,authUserId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(woundInput,input,'wound assessment');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,data.admissionId,Boolean(data.admissionId),Boolean(data.admissionId));
    const result=await client.query(
      'INSERT INTO hms.nursing_wound_records (organization_id,patient_id,encounter_id,admission_id,wound_identifier,location,assessment,dimensions,appearance,dressing_intervention,status,assessed_by_user_id,assessed_by_staff_id,assessed_at) '+
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,COALESCE($14::timestamptz,now())) RETURNING *',
      [organizationId,data.patientId,data.encounterId,data.admissionId??null,data.woundIdentifier,data.location,data.assessment??null,
        data.dimensions?JSON.stringify(data.dimensions):null,data.appearance??null,data.dressingIntervention??null,data.status,actor.appUserId,actor.staffId,data.assessedAt??null],
    );
    const wound=result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_WOUND_RECORDED','nursing_wound_records',wound.id,{
      patientId:wound.patient_id,encounterId:wound.encounter_id,newValues:{status:wound.status,locationRecorded:true},
    },meta);
    return wound;
  });
}

export async function listNursingWounds(organizationId:string,patientId:string,limitInput:unknown=50) {
  const {limit}=clampNursingPage(limitInput,0);
  const result=await query(
    'SELECT wr.id,wr.admission_id,wr.wound_identifier,wr.location,wr.assessment,wr.dimensions,wr.appearance,wr.dressing_intervention,wr.status,wr.assessed_at '+
    'FROM hms.nursing_wound_records wr JOIN hms.patients p ON p.id=wr.patient_id '+
    'WHERE wr.patient_id=$1 AND wr.organization_id=$2 AND p.organization_id=$2 ORDER BY wr.assessed_at DESC,wr.id DESC LIMIT $3',
    [patientId,organizationId,limit],
  );
  return {items:result.rows,limit};
}

export async function correctNursingWound(organizationId:string,authUserId:string,woundId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(woundCorrection,input,'wound correction');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT wr.* FROM hms.nursing_wound_records wr JOIN hms.patients p ON p.id=wr.patient_id WHERE wr.id=$1 AND wr.organization_id=$2 AND p.organization_id=$2 FOR UPDATE OF wr',
      [woundId,organizationId],
    );
    const old=locked.rows[0];if(!old)throw new NotFoundError('Wound assessment was not found.');
    const version=await client.query<{next_version:number}>(
      'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM hms.nursing_wound_revisions WHERE wound_record_id=$1',[woundId],
    );
    await client.query(
      'INSERT INTO hms.nursing_wound_revisions (wound_record_id,version_number,prior_state,correction_reason,changed_by_user_id,changed_by_staff_id) VALUES ($1,$2,$3::jsonb,$4,$5,$6)',
      [woundId,version.rows[0].next_version,JSON.stringify(old),data.reason,actor.appUserId,actor.staffId],
    );
    const map:Record<string,string>={location:'location',assessment:'assessment',dimensions:'dimensions',appearance:'appearance',dressingIntervention:'dressing_intervention',status:'status'};
    const values:unknown[]=[woundId,organizationId];
    const sets=Object.entries(data.changes).filter(([,v])=>v!==undefined).map(([key,value])=>{
      const column=map[key];if(!column)return '';values.push(key==='dimensions'&&value!==null?JSON.stringify(value):value);
      return column+'=$'+values.length+(key==='dimensions'?'::jsonb':'');
    }).filter(Boolean);
    const result=await client.query(
      'UPDATE hms.nursing_wound_records wr SET '+sets.join(',')+
      ' FROM hms.patients p WHERE wr.id=$1 AND wr.patient_id=p.id AND wr.organization_id=$2 AND p.organization_id=$2 RETURNING wr.*',
      values,
    );
    const next=result.rows[0];if(!next)throw new NotFoundError('Wound assessment was not found.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_WOUND_CORRECTED','nursing_wound_records',woundId,{
      patientId:old.patient_id,encounterId:old.encounter_id,oldValues:{status:old.status},newValues:{status:next.status,version:version.rows[0].next_version},reason:data.reason,
    },meta);
    return next;
  });
}
