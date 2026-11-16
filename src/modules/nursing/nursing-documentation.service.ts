import { z } from 'zod';
import { transaction } from '@/lib/database';
import { ConflictError, NotFoundError } from '@/lib/errors';
import {
  findNursingActor, parseNursingInput, requireNursingPatientEncounter, requireNursingStaff,
  writeNursingAudit, type NursingRequestMeta,
} from './nursing-workflow.service';

const uuid=z.uuid();
const text=(max:number)=>z.string().trim().min(1).max(max);
const optionalText=(max:number)=>z.string().trim().max(max).nullable().optional();
const dateTime=z.string().datetime({offset:true});

const handoverInput=z.object({
  patientId:uuid,encounterId:uuid,admissionId:uuid,toStaffId:uuid,departmentId:uuid.nullable().optional(),
  handoverType:text(100),handedOverAt:dateTime.nullable().optional(),
  situation:optionalText(4000),background:optionalText(4000),assessment:optionalText(4000),
  recommendation:optionalText(4000),pendingItems:optionalText(4000),
}).strict();

const noteInput=z.object({
  patientId:uuid,encounterId:uuid.nullable().optional(),
  noteType:z.enum(['nursing_progress','nursing_shift','nursing_assessment']),
  title:optionalText(255),body:text(12000),
}).strict();

const amendmentInput=z.object({
  noteId:uuid,body:text(12000),title:optionalText(255),reason:text(2000),
}).strict();
const draftUpdateInput=z.object({
  title:optionalText(255),body:text(12000),
}).strict();

export async function createNursingHandover(organizationId:string,authUserId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(handoverInput,input,'Nursing handover');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,data.admissionId,true,true);
    await requireNursingStaff(client,organizationId,data.toStaffId);
    if(data.departmentId){
      const department=await client.query(
        'SELECT d.id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE d.id=$1 AND f.organization_id=$2 LIMIT 1',
        [data.departmentId,organizationId],
      );
      if(!department.rows[0])throw new NotFoundError('Department was not found in this organization.');
    }
    const result=await client.query(
      'INSERT INTO hms.clinical_handovers (patient_id,encounter_id,admission_id,department_id,from_staff_id,to_staff_id,handover_type,handed_over_at,situation,background,assessment,recommendation,pending_items,metadata) '+
      'VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamptz,now()),$9,$10,$11,$12,$13,\'{}\'::jsonb) RETURNING *',
      [data.patientId,data.encounterId,data.admissionId,data.departmentId??null,actor.staffId,data.toStaffId,data.handoverType,
        data.handedOverAt??null,data.situation??null,data.background??null,data.assessment??null,data.recommendation??null,data.pendingItems??null],
    );
    const handover=result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_HANDOVER_CREATED','clinical_handovers',handover.id,{
      patientId:handover.patient_id,encounterId:handover.encounter_id,newValues:{handoverType:handover.handover_type,acknowledged:false},
    },meta);
    return handover;
  });
}

export async function acknowledgeNursingHandover(organizationId:string,authUserId:string,handoverId:string,meta?:NursingRequestMeta) {
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT ch.* FROM hms.clinical_handovers ch JOIN hms.patients p ON p.id=ch.patient_id WHERE ch.id=$1 AND p.organization_id=$2 FOR UPDATE OF ch',
      [handoverId,organizationId],
    );
    const handover=locked.rows[0];
    if(!handover)throw new NotFoundError('Handover was not found.');
    if(handover.to_staff_id!==actor.staffId)throw new ConflictError('Only the assigned recipient can acknowledge this handover.');
    if(handover.acknowledged_at)return handover;
    const updated=await client.query(
      'UPDATE hms.clinical_handovers SET acknowledged_at=now() WHERE id=$1 AND to_staff_id=$2 AND acknowledged_at IS NULL RETURNING *',
      [handoverId,actor.staffId],
    );
    const row=updated.rows[0];
    if(!row)throw new ConflictError('Handover changed before acknowledgement; reload and try again.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_HANDOVER_ACKNOWLEDGED','clinical_handovers',handoverId,{
      patientId:handover.patient_id,encounterId:handover.encounter_id??undefined,
      oldValues:{acknowledged:false},newValues:{acknowledged:true},
    },meta);
    return row;
  });
}

export async function createNursingNote(organizationId:string,authUserId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(noteInput,input,'Nursing note');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    await requireNursingPatientEncounter(client,organizationId,data.patientId,data.encounterId,null);
    const result=await client.query(
      'INSERT INTO hms.clinical_notes (patient_id,encounter_id,author_staff_id,note_type,title,body,status,signed_at,signed_by,amended_from_note_id,confidential,metadata) '+
      'VALUES ($1,$2,$3,$4,$5,$6,\'draft\',NULL,NULL,NULL,false,\'{}\'::jsonb) RETURNING id,patient_id,encounter_id,author_staff_id,note_type,title,status,created_at,updated_at',
      [data.patientId,data.encounterId??null,actor.staffId,data.noteType,data.title??null,data.body],
    );
    const note=result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_NOTE_CREATED','clinical_notes',note.id,{
      patientId:note.patient_id,encounterId:note.encounter_id??undefined,newValues:{noteType:note.note_type,status:note.status},
    },meta);
    return note;
  });
}

export async function updateNursingDraftNote(organizationId:string,authUserId:string,noteId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(draftUpdateInput,input,'draft Nursing note update');
  return transaction(async(client)=>{
    await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT cn.* FROM hms.clinical_notes cn JOIN hms.patients p ON p.id=cn.patient_id WHERE cn.id=$1 AND p.organization_id=$2 AND cn.note_type LIKE \'nursing%\' FOR UPDATE OF cn',
      [noteId,organizationId],
    );
    const old=locked.rows[0];
    if(!old)throw new NotFoundError('Nursing note was not found.');
    if(old.status!=='draft')throw new ConflictError('Only a draft Nursing note can be edited; signed notes require an amendment.');
    const next=await client.query(
      'UPDATE hms.clinical_notes SET title=$3,body=$4 WHERE id=$1 AND patient_id=$2 AND status=\'draft\' RETURNING id,patient_id,encounter_id,note_type,title,status,created_at,updated_at',
      [noteId,old.patient_id,data.title===undefined?old.title:data.title,data.body],
    );
    const note=next.rows[0];
    if(!note)throw new ConflictError('The Nursing note changed before it could be updated.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_NOTE_DRAFT_UPDATED','clinical_notes',note.id,{
      patientId:note.patient_id,encounterId:note.encounter_id??undefined,oldValues:{status:'draft'},newValues:{status:'draft',edited:true},
    },meta);
    return note;
  });
}

export async function finalizeNursingNote(organizationId:string,authUserId:string,noteId:string,meta?:NursingRequestMeta) {
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const locked=await client.query(
      'SELECT cn.* FROM hms.clinical_notes cn JOIN hms.patients p ON p.id=cn.patient_id WHERE cn.id=$1 AND p.organization_id=$2 AND cn.note_type LIKE \'nursing%\' FOR UPDATE OF cn',
      [noteId,organizationId],
    );
    const old=locked.rows[0];
    if(!old)throw new NotFoundError('Nursing note was not found.');
    if(old.status!=='draft')throw new ConflictError('Only a draft Nursing note can be finalized.');
    const next=await client.query(
      'UPDATE hms.clinical_notes SET status=\'final\',signed_at=now(),signed_by=$2 WHERE id=$1 AND status=\'draft\' RETURNING id,patient_id,encounter_id,note_type,title,status,signed_at,signed_by,created_at',
      [noteId,actor.staffId],
    );
    const note=next.rows[0];
    if(!note)throw new ConflictError('The Nursing note changed before finalization.');
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_NOTE_FINALIZED','clinical_notes',note.id,{
      patientId:note.patient_id,encounterId:note.encounter_id??undefined,oldValues:{status:'draft'},newValues:{status:'final'},
    },meta);
    return note;
  });
}

export async function amendNursingNote(organizationId:string,authUserId:string,input:unknown,meta?:NursingRequestMeta) {
  const data=parseNursingInput(amendmentInput,input,'Nursing note amendment');
  return transaction(async(client)=>{
    const actor=await findNursingActor(client,organizationId,authUserId);
    const original=await client.query(
      'SELECT cn.* FROM hms.clinical_notes cn JOIN hms.patients p ON p.id=cn.patient_id WHERE cn.id=$1 AND p.organization_id=$2 AND cn.note_type LIKE \'nursing%\' FOR UPDATE OF cn',
      [data.noteId,organizationId],
    );
    const old=original.rows[0];
    if(!old)throw new NotFoundError('Nursing note was not found.');
    if(!['final','amended'].includes(old.status))throw new ConflictError('Only a signed Nursing note can be amended.');
    const result=await client.query(
      'INSERT INTO hms.clinical_notes (patient_id,encounter_id,author_staff_id,note_type,title,body,status,signed_at,signed_by,amended_from_note_id,confidential,metadata) '+
      'VALUES ($1,$2,$3,$4,$5,$6,\'amended\',now(),$3,$7,$8,$9) RETURNING id,patient_id,encounter_id,author_staff_id,note_type,title,status,signed_at,signed_by,amended_from_note_id,created_at',
      [old.patient_id,old.encounter_id,actor.staffId,old.note_type,data.title??old.title,data.body,old.id,old.confidential,old.metadata??{}],
    );
    const note=result.rows[0];
    await writeNursingAudit(client,organizationId,authUserId,'NURSING_NOTE_AMENDED','clinical_notes',note.id,{
      patientId:old.patient_id,encounterId:old.encounter_id??undefined,
      oldValues:{sourceNoteId:old.id,status:old.status},newValues:{status:note.status,amendedFromNoteId:old.id},reason:data.reason,
    },meta);
    return note;
  });
}
