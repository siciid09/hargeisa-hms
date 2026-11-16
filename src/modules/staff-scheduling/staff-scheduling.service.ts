import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { canonicalJson, resolveCorrectionTransition, resolveLeaveTransition, resolveShiftTransition, validateLocalShiftWindow } from './staff-scheduling.rules.mjs';

export interface StaffSchedulingActor { userId: string; organizationId: string; }
type Row = Record<string, unknown>;

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Request body must be a JSON object.');
  return input as Record<string, unknown>;
}
function text(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new ValidationError(`${field} is required and must be at most ${max} characters.`);
  return value.trim();
}
function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new ValidationError(`${field} must be a valid identifier.`);
  return value;
}
function version(value: unknown): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 1) throw new ValidationError('A positive expectedVersion is required.');
  return result;
}
function date(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value) throw new ValidationError(`${field} must be an ISO calendar date.`);
  return value;
}
function iso(value: unknown, field: string): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new ValidationError(`${field} must be a valid timestamp.`);
  return new Date(value).toISOString();
}
function mapRow(row: Row): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), value instanceof Date ? value.toISOString() : value]));
}
function requestKey(input: string | null) {
  const value = input?.trim();
  if (!value || value.length < 8 || value.length > 200) throw new ValidationError('A valid Idempotency-Key header (8 to 200 characters) is required.');
  return value;
}
async function actorFor(client: PoolClient, context: StaffSchedulingActor) {
  const result = await client.query<{ staff_id: string; app_user_id: string; employment_status: string }>(`
    SELECT s.id AS staff_id,u.id AS app_user_id,s.employment_status
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1::uuid AND u.status='active' AND s.organization_id=$2::uuid
    ORDER BY s.updated_at DESC,s.id LIMIT 1
  `, [context.userId, context.organizationId]);
  const found = result.rows[0];
  if (!found) throw new NotFoundError('Authenticated staff identity was not found in this organization.');
  if (found.employment_status !== 'active') throw new ConflictError('The authenticated staff member is not active.');
  return found;
}
async function idempotent<T>(client: PoolClient, context: StaffSchedulingActor, operation: string, rawKey: string | null, input: unknown, facilityId: string | null, work: (requestId: string) => Promise<T>, validateNewRequest?: () => Promise<void>): Promise<T> {
  const key = requestKey(rawKey);
  const actor = await actorFor(client, context);
  const hash = createHash('sha256').update(canonicalJson(input)).digest('hex');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${context.organizationId}:${actor.app_user_id}:${operation}:${key}`]);
  const prior = await client.query<{ id: string; request_hash: string; status: string; response_json: T | null }>(`
    SELECT id,request_hash,status,response_json FROM hms.staff_scheduling_action_requests
    WHERE organization_id=$1::uuid AND actor_user_id=$2::uuid AND operation=$3 AND idempotency_key=$4 FOR UPDATE
  `, [context.organizationId, actor.app_user_id, operation, key]);
  const existing = prior.rows[0];
  if (existing) {
    if (existing.request_hash !== hash) throw new ConflictError('Idempotency-Key was already used with a different request.');
    if (existing.status !== 'completed' || existing.response_json === null) throw new ConflictError('The idempotent request is still in progress.');
    return existing.response_json;
  }
  if (validateNewRequest) await validateNewRequest();
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.staff_scheduling_action_requests(organization_id,facility_id,actor_staff_id,actor_user_id,operation,idempotency_key,request_hash)
    VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7) RETURNING id
  `, [context.organizationId, facilityId, actor.staff_id, actor.app_user_id, operation, key, hash]);
  const result = await work(inserted.rows[0].id);
  await client.query(`UPDATE hms.staff_scheduling_action_requests SET status='completed',response_json=$2::jsonb,completed_at=now() WHERE id=$1::uuid`, [inserted.rows[0].id, JSON.stringify(result)]);
  return result;
}
async function writeHistory(client: PoolClient, context: StaffSchedulingActor, actor: { staff_id: string; app_user_id: string }, fields: { facilityId: string | null; departmentId?: string | null; entityType: string; entityId: string; action: string; version: number; oldValues: unknown; newValues: unknown; reason?: string | null; requestId: string }) {
  await client.query(`INSERT INTO hms.staff_scheduling_history(organization_id,facility_id,department_id,entity_type,entity_id,action,version,old_values,new_values,reason,actor_staff_id,actor_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8::jsonb,$9::jsonb,$10,$11::uuid,$12::uuid,$13::uuid)`, [context.organizationId, fields.facilityId, fields.departmentId ?? null, fields.entityType, fields.entityId, fields.action, fields.version, JSON.stringify(fields.oldValues), JSON.stringify(fields.newValues), fields.reason ?? null, actor.staff_id, actor.app_user_id, fields.requestId]);
}
async function audit(client: PoolClient, context: StaffSchedulingActor, action: string, entity: string, id: string, before: unknown, after: unknown, requestId: string, reason?: string) {
  await writeAuditEvent(client, { organizationId: context.organizationId, authUserId: context.userId, action, entityType: entity, entityId: id, oldValues: before, newValues: after, requestId, reason });
}
async function entityHistory(organizationId:string,entityType:string,id:string,auditType:string){const history=await query<Row>('SELECT id,action,version,old_values,new_values,reason,actor_staff_id,actor_user_id,request_id,occurred_at FROM hms.staff_scheduling_history WHERE organization_id=$1::uuid AND entity_type=$2 AND entity_id=$3::uuid ORDER BY occurred_at,id',[organizationId,entityType,id]);const auditRows=await query<Row>('SELECT id,action,old_values,new_values,reason,user_id,request_id,occurred_at FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type=$2 AND entity_id=$3::uuid ORDER BY occurred_at,id',[organizationId,auditType,id]);return {workflowHistory:history.rows.map(mapRow),auditHistory:auditRows.rows.map(mapRow)};}
async function assertFacilityDepartment(client: PoolClient, context: StaffSchedulingActor, facilityId: string, departmentId: string) {
  const result = await client.query<{ timezone: string }>(`
    SELECT o.timezone FROM hms.facilities f JOIN hms.departments d ON d.facility_id=f.id JOIN hms.organizations o ON o.id=f.organization_id
    WHERE f.id=$1::uuid AND f.organization_id=$2::uuid AND f.active=true AND d.id=$3::uuid AND d.active=true
  `, [facilityId, context.organizationId, departmentId]);
  if (!result.rows[0]) throw new NotFoundError('Active facility and department were not found in this organization.');
  return result.rows[0].timezone;
}
async function assertStaffAssignment(client: PoolClient, context: StaffSchedulingActor, staffId: string, facilityId: string, departmentId: string, scheduledStart?: unknown, scheduledEnd?: unknown) {
  const result = await client.query(`
    SELECT 1 FROM hms.staff s JOIN hms.staff_department_assignments da ON da.staff_id=s.id AND da.active=true
    JOIN hms.departments d ON d.id=da.department_id AND d.active=true
    WHERE s.id=$1::uuid AND s.organization_id=$2::uuid AND s.employment_status='active'
      AND d.id=$3::uuid AND d.facility_id=$4::uuid
      AND ($5::timestamptz IS NULL OR da.starts_at IS NULL OR da.starts_at<=$5::timestamptz)
      AND ($6::timestamptz IS NULL OR da.ends_at IS NULL OR da.ends_at>=$6::timestamptz)
  `, [staffId, context.organizationId, departmentId, facilityId, scheduledStart??null, scheduledEnd??null]);
  if (!result.rowCount) throw new NotFoundError('Active staff assignment was not found in this organization, facility, and department.');
}
async function shiftScope(organizationId: string, shiftId: string) {
  const result = await query<{ facility_id: string; department_id: string }>('SELECT facility_id,department_id FROM hms.staff_shifts WHERE id=$1::uuid AND organization_id=$2::uuid', [shiftId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Shift was not found in this organization.');
  return result.rows[0];
}
async function attendanceScope(organizationId: string, attendanceId: string) {
  const result = await query<{ facility_id: string; department_id: string | null }>('SELECT a.facility_id,ss.department_id FROM hms.attendance a LEFT JOIN hms.staff_shifts ss ON ss.id=a.shift_id AND ss.organization_id=a.organization_id WHERE a.id=$1::uuid AND a.organization_id=$2::uuid', [attendanceId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Attendance record was not found in this organization.');
  return result.rows[0];
}
async function leaveScope(organizationId: string, leaveId: string) {
  const result = await query<{ facility_id: string }>('SELECT facility_id FROM hms.leave_requests WHERE id=$1::uuid AND organization_id=$2::uuid', [leaveId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Leave request was not found in this organization.');
  return result.rows[0];
}
async function correctionScope(organizationId: string, correctionId: string) {
  const result = await query<{ facility_id: string; department_id: string }>('SELECT facility_id,department_id FROM hms.attendance_correction_requests WHERE id=$1::uuid AND organization_id=$2::uuid', [correctionId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Attendance correction request was not found in this organization.');
  return result.rows[0];
}

export async function findShiftScope(organizationId: string, id: string) { return shiftScope(organizationId, uuid(id, 'shiftId')); }
export async function findAttendanceScope(organizationId: string, id: string) { return attendanceScope(organizationId, uuid(id, 'attendanceId')); }
export async function findLeaveScope(organizationId: string, id: string) { return leaveScope(organizationId, uuid(id, 'leaveRequestId')); }
export async function findCorrectionScope(organizationId: string, id: string) { return correctionScope(organizationId, uuid(id, 'correctionId')); }
export async function schedulingContext(context:StaffSchedulingActor,facilityValue:string,departmentValue?:string|null){const facilityId=uuid(facilityValue,'facilityId');const departmentId=departmentValue?uuid(departmentValue,'departmentId'):null;const result=await query<{timezone:string}>(`SELECT o.timezone FROM hms.facilities f JOIN hms.organizations o ON o.id=f.organization_id LEFT JOIN hms.departments d ON d.id=$3::uuid AND d.facility_id=f.id AND d.active=true WHERE f.id=$1::uuid AND f.organization_id=$2::uuid AND f.active=true AND ($3::uuid IS NULL OR d.id IS NOT NULL)`,[facilityId,context.organizationId,departmentId]);if(!result.rows[0])throw new NotFoundError('Active facility and department were not found in this organization.');return {facilityId,departmentId,timezone:result.rows[0].timezone};}

export async function listShifts(context: StaffSchedulingActor, filters: URLSearchParams) {
  const facilityId = uuid(filters.get('facilityId'), 'facilityId');
  const from = filters.get('from') ? date(filters.get('from'), 'from') : null;
  const through = filters.get('through') ? date(filters.get('through'), 'through') : null;
  const departmentId = filters.get('departmentId') ? uuid(filters.get('departmentId'), 'departmentId') : null;
  const staffId=filters.get('staffId')?uuid(filters.get('staffId'),'staffId'):null;
  const workflowStatus=filters.get('workflowStatus');if(workflowStatus&&!['scheduled','in_progress','completed','cancelled','missed'].includes(workflowStatus))throw new ValidationError('Unsupported shift status filter.');
  const shiftType=filters.get('shiftType')?text(filters.get('shiftType'),'shiftType',100):null;
  if (from && through && through < from) throw new ValidationError('through must not precede from.');
  const result = await query<Row>(`
    SELECT ss.*,to_char(ss.scheduled_start AT TIME ZONE ss.shift_timezone,'HH24:MI') AS local_start_time,
      to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone,'YYYY-MM-DD') AS shift_end_date,
      to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone,'HH24:MI') AS local_end_time,
      s.first_name,s.last_name,s.employee_number AS staff_number,d.name AS department_name,l.name AS location_name
    FROM hms.staff_shifts ss JOIN hms.staff s ON s.id=ss.staff_id AND s.organization_id=ss.organization_id
    LEFT JOIN hms.departments d ON d.id=ss.department_id AND d.facility_id=ss.facility_id
    LEFT JOIN hms.locations l ON l.id=ss.location_id AND l.facility_id=ss.facility_id
    WHERE ss.organization_id=$1::uuid AND ss.facility_id=$2::uuid AND ss.workflow_status<>'legacy_review'
      AND ($3::uuid IS NULL OR ss.department_id=$3::uuid)
      AND ($4::date IS NULL OR ss.scheduled_end > ($4::date::timestamp AT TIME ZONE ss.shift_timezone))
      AND ($5::date IS NULL OR ss.scheduled_start < (($5::date+1)::timestamp AT TIME ZONE ss.shift_timezone))
      AND ($6::text IS NULL OR ss.workflow_status=$6::text) AND ($7::uuid IS NULL OR ss.staff_id=$7::uuid)
      AND ($8::text IS NULL OR ss.shift_type=$8::text)
    ORDER BY ss.scheduled_start,ss.staff_id LIMIT 500
  `, [context.organizationId, facilityId, departmentId, from, through,workflowStatus,staffId,shiftType]);
  return result.rows.map(mapRow);
}
export async function listAssignableStaff(context:StaffSchedulingActor,filters:URLSearchParams){const facilityId=uuid(filters.get('facilityId'),'facilityId');const departmentId=uuid(filters.get('departmentId'),'departmentId');const result=await query<Row>(`SELECT DISTINCT s.id,s.first_name,s.last_name,s.employee_number AS staff_number FROM hms.staff s JOIN hms.staff_department_assignments da ON da.staff_id=s.id AND da.active=true JOIN hms.departments d ON d.id=da.department_id AND d.active=true JOIN hms.facilities f ON f.id=d.facility_id WHERE s.organization_id=$1::uuid AND s.employment_status='active' AND f.organization_id=$1::uuid AND f.id=$2::uuid AND f.active=true AND d.id=$3::uuid ORDER BY s.last_name NULLS LAST,s.first_name NULLS LAST,s.employee_number LIMIT 500`,[context.organizationId,facilityId,departmentId]);if(!result.rows.length){const valid=await query('SELECT 1 FROM hms.facilities f JOIN hms.departments d ON d.facility_id=f.id WHERE f.id=$1::uuid AND f.organization_id=$2::uuid AND d.id=$3::uuid',[facilityId,context.organizationId,departmentId]);if(!valid.rowCount)throw new NotFoundError('Department was not found in this facility.');}return result.rows.map(mapRow);}
export async function getShift(context: StaffSchedulingActor, id: string) {
  const result = await query<Row>(`SELECT ss.*,to_char(ss.scheduled_start AT TIME ZONE ss.shift_timezone,'HH24:MI') AS local_start_time,to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone,'YYYY-MM-DD') AS shift_end_date,to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone,'HH24:MI') AS local_end_time,s.first_name,s.last_name,s.employee_number AS staff_number,d.name AS department_name,l.name AS location_name FROM hms.staff_shifts ss JOIN hms.staff s ON s.id=ss.staff_id AND s.organization_id=ss.organization_id LEFT JOIN hms.departments d ON d.id=ss.department_id AND d.facility_id=ss.facility_id LEFT JOIN hms.locations l ON l.id=ss.location_id AND l.facility_id=ss.facility_id WHERE ss.id=$1::uuid AND ss.organization_id=$2::uuid AND ss.workflow_status<>'legacy_review'`, [uuid(id,'shiftId'),context.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Shift was not found in this organization.');
  return {...mapRow(result.rows[0]),...await entityHistory(context.organizationId,'shift',String(result.rows[0].id),'staff_shift')};
}

export async function createShift(context: StaffSchedulingActor, input: unknown, key: string | null) {
  const data = record(input); const facilityId=uuid(data.facilityId,'facilityId'); const departmentId=uuid(data.departmentId,'departmentId');
  const staffId=uuid(data.staffId,'staffId'); const shiftDate=date(data.shiftDate,'shiftDate'); const endDate=date(data.endDate??data.shiftDate,'endDate');
  const startTime=text(data.startTime,'startTime',8); const endTime=text(data.endTime,'endTime',8); const notes=typeof data.notes==='string'?data.notes.trim().slice(0,2000):null;
  const locationId=data.locationId==null?null:uuid(data.locationId,'locationId'); const shiftType=data.shiftType==null?null:text(data.shiftType,'shiftType',100);
  const confirmOverlap=data.confirmOverlap===true;
  return transaction((client)=>idempotent(client,context,'staff_scheduling.create',key,{facilityId,departmentId,staffId,shiftDate,endDate,startTime,endTime,locationId,shiftType,notes,confirmOverlap},facilityId,async(requestId)=>{
    const actor=await actorFor(client,context); const timezone=await assertFacilityDepartment(client,context,facilityId,departmentId);
    if (!validateLocalShiftWindow({shiftDate,startTime,endDate,endTime,timezone})) throw new ValidationError('Shift local date/time window or organization timezone is invalid.');
    if(locationId){const located=await client.query('SELECT 1 FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid AND (department_id IS NULL OR department_id=$3::uuid) AND active=true',[locationId,facilityId,departmentId]);if(!located.rowCount)throw new ValidationError('Location must be active in the selected facility and department.');}
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${context.organizationId}:staff:${staffId}:schedule-overlap`]);
    const window=await client.query<{start_at:Date;end_at:Date}>(`SELECT ($1::date+$2::time) AT TIME ZONE $3 AS start_at,($4::date+$5::time) AT TIME ZONE $3 AS end_at`,[shiftDate,startTime,timezone,endDate,endTime]);
    if(window.rows[0].end_at<=window.rows[0].start_at) throw new ValidationError('Shift end must occur after shift start.');
    await assertStaffAssignment(client,context,staffId,facilityId,departmentId,window.rows[0].start_at,window.rows[0].end_at);
    const overlap=await client.query(`SELECT 1 FROM hms.staff_shifts WHERE organization_id=$1::uuid AND staff_id=$2::uuid AND workflow_status IN ('scheduled','in_progress') AND scheduled_start<$4 AND scheduled_end>$3 LIMIT 1`,[context.organizationId,staffId,window.rows[0].start_at,window.rows[0].end_at]);
    if(overlap.rowCount&&!confirmOverlap) throw new ConflictError('This staff member has an overlapping active shift. Confirm the overlap explicitly to continue.');
    const created=await client.query<Row>(`INSERT INTO hms.staff_shifts(organization_id,facility_id,staff_id,department_id,location_id,shift_type,scheduled_start,scheduled_end,status,notes,shift_date,shift_timezone,workflow_status,assignment_status,overlap_decision,version,created_at,updated_at,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8,'scheduled',$9,$10::date,$11,'scheduled','assigned',$12,1,now(),now(),$13::uuid,$14::uuid,$13::uuid,$14::uuid) RETURNING *`,[context.organizationId,facilityId,staffId,departmentId,locationId,shiftType,window.rows[0].start_at,window.rows[0].end_at,notes,shiftDate,timezone,overlap.rowCount?'confirmed_overlap':'no_conflict',actor.staff_id,actor.app_user_id]);
    const row=created.rows[0]; await writeHistory(client,context,actor,{facilityId,departmentId,entityType:'shift',entityId:String(row.id),action:'created',version:1,oldValues:null,newValues:row,requestId}); await audit(client,context,'staff_scheduling.create','staff_shift',String(row.id),null,row,requestId);
    return mapRow(row);
  },async()=>{await assertFacilityDepartment(client,context,facilityId,departmentId)}));
}

export async function shiftAction(context: StaffSchedulingActor, id: string, action: 'reschedule'|'reassign'|'cancel'|'mark_missed', input: unknown, key: string | null) {
  const data=record(input); const expected=version(data.expectedVersion); const reason=data.reason==null?null:text(data.reason,'reason',1000); const shiftId=uuid(id,'shiftId');
  return transaction((client)=>idempotent(client,context,`staff_scheduling.${action}`,key,{shiftId,action,...data},null,async(requestId)=>{
    const actor=await actorFor(client,context); const selected=await client.query<Row>('SELECT * FROM hms.staff_shifts WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[shiftId,context.organizationId]); const before=selected.rows[0]; if(!before)throw new NotFoundError('Shift was not found in this organization.');
    if(Number(before.version)!==expected)throw new ConflictError('Shift version changed; refresh and retry.');
    const transition=resolveShiftTransition(String(before.workflow_status),action); if(!transition)throw new ConflictError('This shift action is not allowed from its current state.');
    let staffId=String(before.staff_id); let start=before.scheduled_start; let end=before.scheduled_end; let shiftDate=before.shift_date; let overlapDecision=before.overlap_decision;
    if(action==='reassign') {
      staffId=uuid(data.staffId,'staffId');await assertFacilityDepartment(client,context,String(before.facility_id),String(before.department_id));await assertStaffAssignment(client,context,staffId,String(before.facility_id),String(before.department_id),before.scheduled_start,before.scheduled_end);
      if(before.location_id){const location=await client.query('SELECT 1 FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid AND (department_id IS NULL OR department_id=$3::uuid) AND active=true',[before.location_id,before.facility_id,before.department_id]);if(!location.rowCount)throw new ConflictError('The shift location is no longer active in this facility and department.');}
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${context.organizationId}:staff:${staffId}:schedule-overlap`]);
      const overlap=await client.query('SELECT 1 FROM hms.staff_shifts WHERE organization_id=$1::uuid AND staff_id=$2::uuid AND id<>$3::uuid AND workflow_status IN (\'scheduled\',\'in_progress\') AND scheduled_start<$5 AND scheduled_end>$4 LIMIT 1',[context.organizationId,staffId,shiftId,before.scheduled_start,before.scheduled_end]);
      if(overlap.rowCount&&data.confirmOverlap!==true)throw new ConflictError('This staff member has an overlapping active shift. Confirm the overlap explicitly to continue.');overlapDecision=overlap.rowCount?'confirmed_overlap':'no_conflict';
    }
    if(action==='reschedule'){
      const newDate=date(data.shiftDate,'shiftDate');const newEndDate=date(data.endDate??data.shiftDate,'endDate');const st=text(data.startTime,'startTime',8);const et=text(data.endTime,'endTime',8);const timezone=String(before.shift_timezone);
      if(!validateLocalShiftWindow({shiftDate:newDate,startTime:st,endDate:newEndDate,endTime:et,timezone}))throw new ValidationError('Shift local date/time window is invalid.');
      await assertFacilityDepartment(client,context,String(before.facility_id),String(before.department_id));
      const converted=await client.query<{start_at:Date;end_at:Date}>('SELECT ($1::date+$2::time) AT TIME ZONE $3 AS start_at,($4::date+$5::time) AT TIME ZONE $3 AS end_at',[newDate,st,timezone,newEndDate,et]);const startAt=converted.rows[0].start_at;const endAt=converted.rows[0].end_at;start=startAt;end=endAt;shiftDate=newDate;
      if(endAt<=startAt)throw new ValidationError('Shift end must occur after shift start.');
      await assertStaffAssignment(client,context,staffId,String(before.facility_id),String(before.department_id),startAt,endAt);
      if(before.location_id){const location=await client.query('SELECT 1 FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid AND (department_id IS NULL OR department_id=$3::uuid) AND active=true',[before.location_id,before.facility_id,before.department_id]);if(!location.rowCount)throw new ConflictError('The shift location is no longer active in this facility and department.');}
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${context.organizationId}:staff:${staffId}:schedule-overlap`]);
      const overlap=await client.query('SELECT 1 FROM hms.staff_shifts WHERE organization_id=$1::uuid AND staff_id=$2::uuid AND id<>$3::uuid AND workflow_status IN (\'scheduled\',\'in_progress\') AND scheduled_start<$5 AND scheduled_end>$4 LIMIT 1',[context.organizationId,staffId,shiftId,start,end]);
      if(overlap.rowCount&&data.confirmOverlap!==true)throw new ConflictError('This staff member has an overlapping active shift. Confirm the overlap explicitly to continue.'); overlapDecision=overlap.rowCount?'confirmed_overlap':'no_conflict';
    }
    const updated=await client.query<Row>(`UPDATE hms.staff_shifts SET staff_id=$3::uuid,scheduled_start=$4,scheduled_end=$5,shift_date=$6::date,status=$7,workflow_status=$7,assignment_status='assigned',overlap_decision=$8,updated_at=now(),updated_by_staff_id=$9::uuid,updated_by_user_id=$10::uuid,version=version+1 WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$11 RETURNING *`,[shiftId,context.organizationId,staffId,start,end,shiftDate,transition.to,overlapDecision,actor.staff_id,actor.app_user_id,expected]);
    const after=updated.rows[0];if(!after)throw new ConflictError('Shift version changed; refresh and retry.');
    await writeHistory(client,context,actor,{facilityId:String(before.facility_id),departmentId:String(before.department_id),entityType:'shift',entityId:shiftId,action,version:Number(after.version),oldValues:before,newValues:after,reason,requestId});await audit(client,context,`staff_scheduling.${action}`,'staff_shift',shiftId,before,after,requestId,reason??undefined);return mapRow(after);
  }));
}

export async function listAttendance(context: StaffSchedulingActor, filters: URLSearchParams) {
  const facilityId=uuid(filters.get('facilityId'),'facilityId');const from=filters.get('from')?date(filters.get('from'),'from'):null;const through=filters.get('through')?date(filters.get('through'),'through'):null;const departmentId=filters.get('departmentId')?uuid(filters.get('departmentId'),'departmentId'):null;
  const result=await query<Row>(`SELECT a.*,s.first_name,s.last_name,s.employee_number AS staff_number,ss.department_id,d.name AS department_name,
    to_char(a.check_in_at AT TIME ZONE o.timezone,'YYYY-MM-DD HH24:MI') AS check_in_local_at,
    to_char(a.check_out_at AT TIME ZONE o.timezone,'YYYY-MM-DD HH24:MI') AS check_out_local_at,
    CASE WHEN a.check_in_at IS NOT NULL AND ss.scheduled_start IS NOT NULL
      THEN round(extract(epoch FROM (a.check_in_at-ss.scheduled_start))*1000)::bigint END AS check_in_offset_ms,
    CASE WHEN a.check_out_at IS NOT NULL AND ss.scheduled_end IS NOT NULL
      THEN round(extract(epoch FROM (a.check_out_at-ss.scheduled_end))*1000)::bigint END AS check_out_offset_ms
    FROM hms.attendance a JOIN hms.staff s ON s.id=a.staff_id AND s.organization_id=a.organization_id
    JOIN hms.organizations o ON o.id=a.organization_id
    LEFT JOIN hms.staff_shifts ss ON ss.id=a.shift_id AND ss.organization_id=a.organization_id
    LEFT JOIN hms.departments d ON d.id=ss.department_id AND d.facility_id=a.facility_id
    WHERE a.organization_id=$1::uuid AND a.facility_id=$2::uuid AND a.workflow_status<>'legacy_review'
      AND ($3::date IS NULL OR a.attendance_date >= $3::date) AND ($4::date IS NULL OR a.attendance_date <= $4::date)
      AND ($5::uuid IS NULL OR ss.department_id=$5::uuid)
    ORDER BY a.attendance_date DESC,a.check_in_at DESC LIMIT 500`,[context.organizationId,facilityId,from,through,departmentId]);
  return result.rows.map(mapRow);
}
export async function getAttendance(context:StaffSchedulingActor,id:string){const attendanceId=uuid(id,'attendanceId');const result=await query<Row>(`SELECT a.*,s.first_name,s.last_name,s.employee_number AS staff_number,ss.department_id,d.name AS department_name,
    to_char(a.check_in_at AT TIME ZONE o.timezone,'YYYY-MM-DD HH24:MI') AS check_in_local_at,
    to_char(a.check_out_at AT TIME ZONE o.timezone,'YYYY-MM-DD HH24:MI') AS check_out_local_at,
    CASE WHEN a.check_in_at IS NOT NULL AND ss.scheduled_start IS NOT NULL
      THEN round(extract(epoch FROM (a.check_in_at-ss.scheduled_start))*1000)::bigint END AS check_in_offset_ms,
    CASE WHEN a.check_out_at IS NOT NULL AND ss.scheduled_end IS NOT NULL
      THEN round(extract(epoch FROM (a.check_out_at-ss.scheduled_end))*1000)::bigint END AS check_out_offset_ms
    FROM hms.attendance a JOIN hms.staff s ON s.id=a.staff_id AND s.organization_id=a.organization_id
    JOIN hms.organizations o ON o.id=a.organization_id
    LEFT JOIN hms.staff_shifts ss ON ss.id=a.shift_id AND ss.organization_id=a.organization_id
    LEFT JOIN hms.departments d ON d.id=ss.department_id AND d.facility_id=a.facility_id
    WHERE a.id=$1::uuid AND a.organization_id=$2::uuid AND a.workflow_status<>'legacy_review'`,[attendanceId,context.organizationId]);if(!result.rows[0])throw new NotFoundError('Attendance record was not found in this organization.');const history=await entityHistory(context.organizationId,'attendance',attendanceId,'attendance');const corrections=await query<Row>('SELECT id,status,version,reason,requested_check_in_at,requested_check_out_at,requested_by_staff_id,decided_by_staff_id,requested_at,decided_at FROM hms.attendance_correction_requests WHERE organization_id=$1::uuid AND attendance_id=$2::uuid ORDER BY requested_at',[context.organizationId,attendanceId]);const events=await query<Row>('SELECT id,event_type,occurred_at,actor_staff_id,actor_user_id,request_id FROM hms.staff_attendance_events WHERE organization_id=$1::uuid AND attendance_id=$2::uuid ORDER BY occurred_at,id',[context.organizationId,attendanceId]);return {...mapRow(result.rows[0]),...history,corrections:corrections.rows.map(mapRow),clockEvents:events.rows.map(mapRow)};}
export async function listOwnClockableShifts(context:StaffSchedulingActor,filters:URLSearchParams){const facilityId=uuid(filters.get('facilityId'),'facilityId');const actor=await query<{staff_id:string;employment_status:string}>(`SELECT s.id AS staff_id,s.employment_status FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id WHERE u.auth_user_id=$1::uuid AND u.status='active' AND s.organization_id=$2::uuid ORDER BY s.updated_at DESC,s.id LIMIT 1`,[context.userId,context.organizationId]);if(!actor.rows[0]||actor.rows[0].employment_status!=='active')throw new NotFoundError('Authenticated active staff identity was not found.');const result=await query<Row>(`SELECT ss.*,to_char(ss.scheduled_start AT TIME ZONE ss.shift_timezone,'YYYY-MM-DD HH24:MI') AS local_start_at,to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone,'YYYY-MM-DD HH24:MI') AS local_end_at,s.first_name,s.last_name,s.employee_number AS staff_number,d.name AS department_name FROM hms.staff_shifts ss JOIN hms.staff s ON s.id=ss.staff_id AND s.organization_id=ss.organization_id LEFT JOIN hms.departments d ON d.id=ss.department_id AND d.facility_id=ss.facility_id WHERE ss.staff_id=$1::uuid AND ss.organization_id=$2::uuid AND ss.facility_id=$3::uuid AND ss.workflow_status IN ('scheduled','in_progress') ORDER BY ss.scheduled_start LIMIT 100`,[actor.rows[0].staff_id,context.organizationId,facilityId]);return result.rows.map(mapRow);}
export async function listAttendanceCorrections(context:StaffSchedulingActor,filters:URLSearchParams){const facilityId=uuid(filters.get('facilityId'),'facilityId');const status=filters.get('status');if(status&&!['requested','approved','rejected','cancelled'].includes(status))throw new ValidationError('Unsupported correction status filter.');const departmentId=filters.get('departmentId')?uuid(filters.get('departmentId'),'departmentId'):null;const result=await query<Row>(`SELECT cr.*,a.attendance_date,s.first_name,s.last_name,s.employee_number AS staff_number FROM hms.attendance_correction_requests cr JOIN hms.attendance a ON a.id=cr.attendance_id AND a.organization_id=cr.organization_id JOIN hms.staff s ON s.id=a.staff_id AND s.organization_id=a.organization_id WHERE cr.organization_id=$1::uuid AND cr.facility_id=$2::uuid AND ($3::text IS NULL OR cr.status=$3) AND ($4::uuid IS NULL OR cr.department_id=$4::uuid) ORDER BY cr.requested_at LIMIT 500`,[context.organizationId,facilityId,status,departmentId]);return result.rows.map(mapRow);}
export async function clock(context: StaffSchedulingActor, action:'clock_in'|'clock_out', input:unknown, key:string|null) {
  const data=record(input);const shiftId=uuid(data.shiftId,'shiftId');const expected=version(data.expectedVersion);
  return transaction((client)=>idempotent(client,context,`attendance.${action}`,key,{shiftId,expectedVersion:expected},null,async(requestId)=>{
    const actor=await actorFor(client,context);const selected=await client.query<Row>('SELECT * FROM hms.staff_shifts WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[shiftId,context.organizationId]);const shift=selected.rows[0];if(!shift)throw new NotFoundError('Shift was not found in this organization.');
    if(Number(shift.version)!==expected)throw new ConflictError('Shift version changed; refresh and retry.');if(shift.staff_id!==actor.staff_id)throw new ConflictError('Only the assigned staff member may clock this shift.');
    const transition=resolveShiftTransition(String(shift.workflow_status),action);if(!transition)throw new ConflictError('This clock action is not allowed from the current shift state.');
    if(action==='clock_in'){
      const prior=await client.query('SELECT id FROM hms.attendance WHERE organization_id=$1::uuid AND staff_id=$2::uuid AND attendance_date=$3::date AND shift_id=$4::uuid',[context.organizationId,actor.staff_id,shift.shift_date,shiftId]);if(prior.rowCount)throw new ConflictError('An attendance record already exists for this shift.');
      const made=await client.query<Row>(`INSERT INTO hms.attendance(organization_id,facility_id,staff_id,attendance_date,check_in_at,source,status,workflow_status,shift_id,version,created_at,updated_at,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::date,now(),'staff_scheduling',NULL,'open',$5::uuid,1,now(),now(),$6::uuid,$7::uuid,$6::uuid,$7::uuid) RETURNING *`,[context.organizationId,shift.facility_id,actor.staff_id,shift.shift_date,shiftId,actor.staff_id,actor.app_user_id]);
      const row=made.rows[0];const updated=await client.query<Row>(`UPDATE hms.staff_shifts SET status='in_progress',workflow_status='in_progress',actual_start=now(),version=version+1,updated_at=now(),updated_by_staff_id=$3::uuid,updated_by_user_id=$4::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$5 RETURNING *`,[shiftId,context.organizationId,actor.staff_id,actor.app_user_id,expected]);
      await client.query(`INSERT INTO hms.staff_attendance_events(organization_id,facility_id,department_id,attendance_id,shift_id,staff_id,event_type,occurred_at,actor_staff_id,actor_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'clock_in',now(),$6::uuid,$7::uuid,$8::uuid)`,[context.organizationId,shift.facility_id,shift.department_id,row.id,shiftId,actor.staff_id,actor.app_user_id,requestId]);
      const after=updated.rows[0];await writeHistory(client,context,actor,{facilityId:String(shift.facility_id),departmentId:String(shift.department_id),entityType:'shift',entityId:shiftId,action:'clock_in',version:Number(after.version),oldValues:shift,newValues:after,requestId});await writeHistory(client,context,actor,{facilityId:String(shift.facility_id),departmentId:String(shift.department_id),entityType:'attendance',entityId:String(row.id),action:'clock_in',version:1,oldValues:null,newValues:row,requestId});await audit(client,context,'attendance.clock_in','attendance',String(row.id),null,row,requestId);return {shift:mapRow(after),attendance:mapRow(row)};
    }
    const selectedAttendance=await client.query<Row>(`SELECT * FROM hms.attendance WHERE organization_id=$1::uuid AND shift_id=$2::uuid AND workflow_status='open' FOR UPDATE`,[context.organizationId,shiftId]);const before=selectedAttendance.rows[0];if(!before)throw new ConflictError('No open attendance record exists for this shift.');
    const upd=await client.query<Row>(`UPDATE hms.attendance SET check_out_at=now(),workflow_status='closed',version=version+1,updated_at=now(),updated_by_staff_id=$3::uuid,updated_by_user_id=$4::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$5 RETURNING *`,[before.id,context.organizationId,actor.staff_id,actor.app_user_id,before.version]);if(!upd.rows[0])throw new ConflictError('Attendance version changed; refresh and retry.');
    const shiftUpd=await client.query<Row>(`UPDATE hms.staff_shifts SET status='completed',workflow_status='completed',actual_end=now(),version=version+1,updated_at=now(),updated_by_staff_id=$3::uuid,updated_by_user_id=$4::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$5 RETURNING *`,[shiftId,context.organizationId,actor.staff_id,actor.app_user_id,expected]);
    const after=upd.rows[0];await client.query(`INSERT INTO hms.staff_attendance_events(organization_id,facility_id,department_id,attendance_id,shift_id,staff_id,event_type,occurred_at,actor_staff_id,actor_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'clock_out',now(),$6::uuid,$7::uuid,$8::uuid)`,[context.organizationId,shift.facility_id,shift.department_id,before.id,shiftId,actor.staff_id,actor.app_user_id,requestId]);
    await writeHistory(client,context,actor,{facilityId:String(shift.facility_id),departmentId:String(shift.department_id),entityType:'attendance',entityId:String(after.id),action:'clock_out',version:Number(after.version),oldValues:before,newValues:after,requestId});await writeHistory(client,context,actor,{facilityId:String(shift.facility_id),departmentId:String(shift.department_id),entityType:'shift',entityId:shiftId,action:'clock_out',version:Number(shiftUpd.rows[0].version),oldValues:shift,newValues:shiftUpd.rows[0],requestId});await audit(client,context,'attendance.clock_out','attendance',String(after.id),before,after,requestId);return {shift:mapRow(shiftUpd.rows[0]),attendance:mapRow(after)};
  }));
}

export async function requestAttendanceCorrection(context:StaffSchedulingActor,id:string,input:unknown,key:string|null){
  const data=record(input);const reason=text(data.reason,'reason',1000);const expected=version(data.expectedVersion);const attendanceId=uuid(id,'attendanceId');
  return transaction((client)=>idempotent(client,context,'attendance.correction_request',key,{attendanceId,expectedVersion:expected,reason,requestedCheckInAt:data.requestedCheckInAt??null,requestedCheckOutAt:data.requestedCheckOutAt??null},null,async(requestId)=>{
    const actor=await actorFor(client,context);const selected=await client.query<Row>('SELECT * FROM hms.attendance WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[attendanceId,context.organizationId]);const before=selected.rows[0];if(!before)throw new NotFoundError('Attendance record was not found.');if(before.staff_id!==actor.staff_id)throw new ConflictError('Only the staff member recorded on attendance may request a correction.');if(Number(before.version)!==expected)throw new ConflictError('Attendance version changed; refresh and retry.');if(!['closed','corrected'].includes(String(before.workflow_status)))throw new ConflictError('Only closed attendance can be corrected.');
    const requestedIn=data.requestedCheckInAt==null?null:iso(data.requestedCheckInAt,'requestedCheckInAt');const requestedOut=data.requestedCheckOutAt==null?null:iso(data.requestedCheckOutAt,'requestedCheckOutAt');if(requestedIn===null&&requestedOut===null)throw new ValidationError('At least one corrected timestamp is required.');const effectiveIn=requestedIn??before.check_in_at;const effectiveOut=requestedOut??before.check_out_at;if(effectiveIn!=null&&effectiveOut!=null&&Date.parse(String(effectiveOut))<Date.parse(String(effectiveIn)))throw new ValidationError('Corrected clock-out cannot precede clock-in.');
    const shift=await client.query<{department_id:string}>('SELECT department_id FROM hms.staff_shifts WHERE id=$1::uuid AND organization_id=$2::uuid',[before.shift_id,context.organizationId]);const made=await client.query<Row>(`INSERT INTO hms.attendance_correction_requests(organization_id,facility_id,department_id,attendance_id,requested_check_in_at,requested_check_out_at,original_check_in_at,original_check_out_at,reason,requested_by_staff_id,requested_by_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10::uuid,$11::uuid,$12::uuid) RETURNING *`,[context.organizationId,before.facility_id,shift.rows[0]?.department_id,before.id,requestedIn,requestedOut,before.check_in_at,before.check_out_at,reason,actor.staff_id,actor.app_user_id,requestId]);const correction=made.rows[0];
    await writeHistory(client,context,actor,{facilityId:String(before.facility_id),departmentId:shift.rows[0]?.department_id??null,entityType:'attendance_correction',entityId:String(correction.id),action:'requested',version:1,oldValues:null,newValues:correction,reason,requestId});await audit(client,context,'attendance.correction_request','attendance_correction',String(correction.id),null,correction,requestId,reason);return mapRow(correction);
  }));
}
export async function reviewAttendanceCorrection(context:StaffSchedulingActor,id:string,action:'approve'|'reject',input:unknown,key:string|null){
  const data=record(input);const expected=version(data.expectedVersion);const reason=data.reason==null?null:text(data.reason,'reason',1000);if(action==='reject'&&!reason)throw new ValidationError('A reason is required to reject a correction.');const correctionId=uuid(id,'correctionId');
  return transaction((client)=>idempotent(client,context,`attendance.correction.${action}`,key,{correctionId,expectedVersion:expected,reason},null,async(requestId)=>{
    const actor=await actorFor(client,context);const selected=await client.query<Row>('SELECT * FROM hms.attendance_correction_requests WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[correctionId,context.organizationId]);const before=selected.rows[0];if(!before)throw new NotFoundError('Attendance correction request was not found.');if(Number(before.version)!==expected)throw new ConflictError('Correction request version changed; refresh and retry.');const transition=resolveCorrectionTransition(String(before.status),action);if(!transition)throw new ConflictError('This correction action is not allowed from its current state.');
    const attendanceResult=await client.query<Row>('SELECT * FROM hms.attendance WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[before.attendance_id,context.organizationId]);const attendance=attendanceResult.rows[0];if(!attendance)throw new NotFoundError('Attendance record was not found.');const sameTime=(left:unknown,right:unknown)=>{if(left==null||right==null)return left==null&&right==null;return new Date(String(left)).getTime()===new Date(String(right)).getTime();};if(!sameTime(attendance.check_in_at,before.original_check_in_at)||!sameTime(attendance.check_out_at,before.original_check_out_at))throw new ConflictError('Attendance has changed since the correction was requested.');
    if(action==='reject'){
      const changed=await client.query<Row>(`UPDATE hms.attendance_correction_requests SET status='rejected',version=version+1,decided_by_staff_id=$3::uuid,decided_by_user_id=$4::uuid,decision_reason=$5,decided_at=now() WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$6 RETURNING *`,[correctionId,context.organizationId,actor.staff_id,actor.app_user_id,reason,expected]);const after=changed.rows[0];await writeHistory(client,context,actor,{facilityId:String(before.facility_id),departmentId:String(before.department_id),entityType:'attendance_correction',entityId:correctionId,action,version:Number(after.version),oldValues:before,newValues:after,reason,requestId});await audit(client,context,'attendance.correction_reject','attendance_correction',correctionId,before,after,requestId,reason??undefined);return mapRow(after);
    }
    const newAttendanceVersion=Number(attendance.version)+1;const changed=await client.query<Row>(`UPDATE hms.attendance_correction_requests SET status='approved',version=version+1,decided_by_staff_id=$3::uuid,decided_by_user_id=$4::uuid,decision_reason=$5,decided_at=now(),applied_at=now(),applied_attendance_version=$6 WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$7 RETURNING *`,[correctionId,context.organizationId,actor.staff_id,actor.app_user_id,reason,newAttendanceVersion,expected]);const appliedCorrection=changed.rows[0];
    const inValue=before.requested_check_in_at??attendance.check_in_at;const outValue=before.requested_check_out_at??attendance.check_out_at;const updated=await client.query<Row>(`UPDATE hms.attendance SET check_in_at=$3,check_out_at=$4,workflow_status='corrected',version=version+1,updated_at=now(),updated_by_staff_id=$5::uuid,updated_by_user_id=$6::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$7 RETURNING *`,[attendance.id,context.organizationId,inValue,outValue,actor.staff_id,actor.app_user_id,attendance.version]);if(!updated.rows[0])throw new ConflictError('Attendance version changed; refresh and retry.');
    const after=updated.rows[0];await writeHistory(client,context,actor,{facilityId:String(before.facility_id),departmentId:String(before.department_id),entityType:'attendance_correction',entityId:correctionId,action,version:Number(appliedCorrection.version),oldValues:before,newValues:appliedCorrection,reason,requestId});await writeHistory(client,context,actor,{facilityId:String(attendance.facility_id),departmentId:String(before.department_id),entityType:'attendance',entityId:String(attendance.id),action:'corrected',version:Number(after.version),oldValues:attendance,newValues:after,reason,requestId});await audit(client,context,'attendance.correction_approve','attendance',String(attendance.id),attendance,after,requestId,reason??undefined);return {correction:mapRow(appliedCorrection),attendance:mapRow(after)};
  }));
}

export async function listLeaveRequests(context:StaffSchedulingActor,filters:URLSearchParams){const facilityId=uuid(filters.get('facilityId'),'facilityId');const state=filters.get('workflowStatus');const result=await query<Row>(`SELECT lr.*,s.first_name,s.last_name,s.employee_number AS staff_number FROM hms.leave_requests lr JOIN hms.staff s ON s.id=lr.staff_id AND s.organization_id=lr.organization_id WHERE lr.organization_id=$1::uuid AND lr.facility_id=$2::uuid AND lr.workflow_status<>'legacy_review' AND ($3::text IS NULL OR lr.workflow_status=$3) ORDER BY lr.requested_at DESC LIMIT 500`,[context.organizationId,facilityId,state]);return result.rows.map(mapRow);}
export async function getLeaveRequest(context:StaffSchedulingActor,id:string){const leaveId=uuid(id,'leaveRequestId');const result=await query<Row>(`SELECT lr.*,s.first_name,s.last_name,s.employee_number AS staff_number FROM hms.leave_requests lr JOIN hms.staff s ON s.id=lr.staff_id AND s.organization_id=lr.organization_id WHERE lr.id=$1::uuid AND lr.organization_id=$2::uuid AND lr.workflow_status<>'legacy_review'`,[leaveId,context.organizationId]);if(!result.rows[0])throw new NotFoundError('Leave request was not found in this organization.');const history=await query<Row>('SELECT id,action,version,old_values,new_values,reason,actor_staff_id,actor_user_id,request_id,occurred_at FROM hms.leave_request_history WHERE organization_id=$1::uuid AND leave_request_id=$2::uuid ORDER BY occurred_at,id',[context.organizationId,leaveId]);const auditRows=await query<Row>('SELECT id,action,old_values,new_values,reason,user_id,request_id,occurred_at FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type=\'leave_request\' AND entity_id=$2 ORDER BY occurred_at,id',[context.organizationId,leaveId]);return {...mapRow(result.rows[0]),workflowHistory:history.rows.map(mapRow),auditHistory:auditRows.rows.map(mapRow)};}
export async function createLeaveRequest(context:StaffSchedulingActor,input:unknown,key:string|null){
  const data=record(input);const facilityId=uuid(data.facilityId,'facilityId');const leaveType=text(data.leaveType,'leaveType',100);const start=date(data.startDate,'startDate');const end=date(data.endDate,'endDate');const reason=data.reason==null?null:text(data.reason,'reason',2000);
  if(end<start)throw new ValidationError('endDate must not precede startDate.');
  return transaction((client)=>idempotent(client,context,'leave_requests.create',key,{facilityId,leaveType,startDate:start,endDate:end,reason},facilityId,async(requestId)=>{
    const actor=await actorFor(client,context);
    const facility=await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid AND active=true',[facilityId,context.organizationId]);
    if(!facility.rowCount)throw new NotFoundError('Active facility was not found in this organization.');
    const assigned=await client.query('SELECT 1 FROM hms.staff_department_assignments da JOIN hms.departments d ON d.id=da.department_id AND d.facility_id=$2::uuid AND d.active WHERE da.staff_id=$1::uuid AND da.active LIMIT 1',[actor.staff_id,facilityId]);
    if(!assigned.rowCount)throw new ConflictError('An active department assignment at this facility is required to request leave.');
    const created=await client.query<Row>(`INSERT INTO hms.leave_requests(organization_id,facility_id,staff_id,leave_type,start_date,end_date,reason,status,workflow_status,requested_at,created_by_user_id,updated_by_staff_id,updated_by_user_id,version,updated_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5::date,$6::date,$7,'requested','requested',now(),$8::uuid,$3::uuid,$8::uuid,1,now()) RETURNING *`,[context.organizationId,facilityId,actor.staff_id,leaveType,start,end,reason,actor.app_user_id]);
    const row=created.rows[0];
    await client.query(`INSERT INTO hms.leave_request_history(organization_id,facility_id,leave_request_id,action,version,old_values,new_values,actor_staff_id,actor_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,'created',1,NULL,$4::jsonb,$5::uuid,$6::uuid,$7::uuid)`,[context.organizationId,facilityId,row.id,JSON.stringify(row),actor.staff_id,actor.app_user_id,requestId]);
    await audit(client,context,'leave_requests.create','leave_request',String(row.id),null,row,requestId);
    return mapRow(row);
  },async()=>{
    const facility=await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid AND active=true',[facilityId,context.organizationId]);
    if(!facility.rowCount)throw new NotFoundError('Active facility was not found in this organization.');
  }));
}
export async function leaveAction(context:StaffSchedulingActor,id:string,action:'review'|'approve'|'reject'|'cancel',input:unknown,key:string|null){const data=record(input);const expected=version(data.expectedVersion);const reason=data.reason==null?null:text(data.reason,'reason',1000);if(action==='reject'&&!reason)throw new ValidationError('A reason is required to reject a leave request.');const leaveId=uuid(id,'leaveRequestId');return transaction((client)=>idempotent(client,context,`leave_requests.${action}`,key,{leaveId,expectedVersion:expected,reason},null,async(requestId)=>{const actor=await actorFor(client,context);const selected=await client.query<Row>('SELECT * FROM hms.leave_requests WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[leaveId,context.organizationId]);const before=selected.rows[0];if(!before)throw new NotFoundError('Leave request was not found.');if(Number(before.version)!==expected)throw new ConflictError('Leave request version changed; refresh and retry.');if(action==='cancel'&&before.staff_id!==actor.staff_id)throw new ConflictError('Only the requesting staff member may cancel this leave request.');const transition=resolveLeaveTransition(String(before.workflow_status),action);if(!transition)throw new ConflictError('This leave action is not allowed from its current state.');const updated=await client.query<Row>(`UPDATE hms.leave_requests SET workflow_status=$3,status=$3,approved_by_staff_id=CASE WHEN $3='approved' THEN $4::uuid ELSE approved_by_staff_id END,approved_at=CASE WHEN $3='approved' THEN now() ELSE approved_at END,rejection_reason=CASE WHEN $3='rejected' THEN $5 ELSE rejection_reason END,reviewed_by_staff_id=$4::uuid,reviewed_by_user_id=$6::uuid,reviewed_at=now(),version=version+1,updated_at=now(),updated_by_staff_id=$4::uuid,updated_by_user_id=$6::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$7 RETURNING *`,[leaveId,context.organizationId,transition.to,actor.staff_id,reason,actor.app_user_id,expected]);const after=updated.rows[0];if(!after)throw new ConflictError('Leave request version changed; refresh and retry.');await client.query(`INSERT INTO hms.leave_request_history(organization_id,facility_id,leave_request_id,action,version,old_values,new_values,reason,actor_staff_id,actor_user_id,request_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb,$7::jsonb,$8,$9::uuid,$10::uuid,$11::uuid)`,[context.organizationId,before.facility_id,leaveId,action,after.version,JSON.stringify(before),JSON.stringify(after),reason,actor.staff_id,actor.app_user_id,requestId]);await audit(client,context,`leave_requests.${action}`,'leave_request',leaveId,before,after,requestId,reason??undefined);return mapRow(after);}));}
