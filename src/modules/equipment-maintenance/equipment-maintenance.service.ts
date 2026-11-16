import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  isAssignableWorkOrder, isTerminalWorkOrder, resolveAssetTransition, resolveWorkOrderTransition, stableRequestHash,
} from './equipment-maintenance.rules.mjs';
import {
  createWorkOrderSchema, equipmentActionSchema, inspectionRecordSchema, listEquipmentSchema,
  inspectionRequirementSchema, listWorkOrdersSchema, maintenancePlanSchema, registerEquipmentSchema,
  updateEquipmentSchema, updateWorkOrderSchema, workOrderActionSchema,
} from './equipment-maintenance.validation';

export interface EquipmentActorContext { userId: string; organizationId: string; }
type DbRow = Record<string, unknown>;

function camelKey(key: string) { return key.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()); }
function toCamel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toCamel);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [camelKey(key), toCamel(item)]));
  }
  return value instanceof Date ? value.toISOString() : value;
}
function numberValue(value:unknown):number|null{if(value===null||value===undefined)return null;const result=Number(value);return Number.isFinite(result)?result:null;}
function dateValue(value:unknown):string|null{if(value===null||value===undefined)return null;return value instanceof Date?value.toISOString():String(value);}
function mapEquipment(row:DbRow){return{
  id:row.id,organizationId:row.organization_id,facilityId:row.facility_id,assetNumber:row.asset_number,assetType:row.asset_type,
  name:row.name,manufacturer:row.manufacturer,model:row.model,serialNumber:row.serial_number,departmentId:row.department_id,
  locationId:row.location_id,purchaseDate:dateValue(row.purchase_date),purchaseCost:numberValue(row.purchase_cost),
  warrantyExpiryDate:dateValue(row.warranty_expiry_date),expectedLifeYears:numberValue(row.expected_life_years),
  status:row.status,lifecycleStatus:row.lifecycle_status,version:row.version,criticality:row.criticality,metadata:row.metadata??{},
  createdAt:dateValue(row.created_at),updatedAt:dateValue(row.updated_at),
};}
function mapWorkOrder(row:DbRow){return{
  id:row.id,organizationId:row.organization_id,facilityId:row.facility_id,departmentId:row.asset_department_id??row.department_id,
  assetId:row.asset_id,assetNumber:row.asset_number,assetName:row.asset_name,assetLifecycleStatus:row.asset_lifecycle_status,
  maintenanceType:row.maintenance_type,status:row.status,workflowStatus:row.workflow_status,version:row.version,
  scheduledAt:dateValue(row.scheduled_at),startedAt:dateValue(row.started_at),completedAt:dateValue(row.completed_at),
  performedByStaffId:row.performed_by_staff_id,assignedTechnicianStaffId:row.assigned_technician_staff_id,
  supplierId:row.supplier_id,vendorName:row.vendor_name,cost:numberValue(row.cost),findings:row.findings,
  workPerformed:row.work_performed,nextDueAt:dateValue(row.next_due_at),reworkOfId:row.rework_of_id,createdAt:dateValue(row.created_at),
};}
function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(message, result.error.flatten());
  return result.data;
}
function requestHash(input: unknown) { return createHash('sha256').update(stableRequestHash(input)).digest('hex'); }
function requireIdempotencyKey(key: string | null | undefined) {
  const normalized = key?.trim();
  if (!normalized || normalized.length > 200) throw new ValidationError('A valid Idempotency-Key header is required.');
  return normalized;
}
function normalizeRuleError(error: unknown): never {
  const code = error instanceof Error ? error.message : '';
  if (code.startsWith('UNKNOWN_')) throw new ValidationError('Unsupported equipment or maintenance action.');
  if (code.includes('REQUIRED') || code.includes('TARGET') || code.includes('DECISION')) throw new ValidationError('Required action details are missing or invalid.');
  if (code === 'VERIFIED_WORK_REQUIRED') throw new ConflictError('Return to service requires a verified maintenance record.');
  if (code === 'INVALID_EQUIPMENT_TRANSITION' || code === 'INVALID_WORK_ORDER_TRANSITION') throw new ConflictError('The requested lifecycle transition is not allowed from the current state.');
  throw error;
}

async function actorFor(client: PoolClient, context: EquipmentActorContext) {
  const result = await client.query<{ staff_id: string; app_user_id: string }>(`
    SELECT s.id AS staff_id, u.id AS app_user_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1::uuid AND s.organization_id=$2::uuid AND u.status='active' AND s.employment_status='active'
    ORDER BY s.updated_at DESC,s.id LIMIT 2
  `, [context.userId, context.organizationId]);
  const actor = result.rows[0];
  if (!actor) throw new NotFoundError('Authenticated staff identity was not found in this organization.');
  if (result.rows.length !== 1) throw new ForbiddenError('Clinical maintenance actions require exactly one same-organization staff mapping.');
  return actor;
}

async function idempotent<T>(client: PoolClient, context: EquipmentActorContext, operation: string, keyValue: string | null | undefined, input: unknown, facilityId: string | null, work: (requestId: string) => Promise<T>): Promise<T> {
  const key = requireIdempotencyKey(keyValue);
  const hash = requestHash(input);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${context.organizationId}:${operation}:${key}`]);
  const actor = await actorFor(client, context);
  const existing = await client.query<{ id: string; request_hash: string; request_status: string; response_json: T | null; created_by_user_id: string }>(`
    SELECT id,request_hash,request_status,response_json,created_by_user_id FROM hms.equipment_action_requests
    WHERE organization_id=$1::uuid AND operation=$2 AND idempotency_key=$3 FOR UPDATE
  `, [context.organizationId, operation, key]);
  const previous = existing.rows[0];
  if (previous) {
    if (previous.created_by_user_id !== actor.app_user_id) throw new ConflictError('Idempotency-Key belongs to a different authenticated staff member.');
    if (previous.request_hash !== hash) throw new ConflictError('Idempotency-Key was already used with a different request.');
    if (previous.request_status !== 'completed' || previous.response_json === null) throw new ConflictError('The idempotent request is still in progress.');
    return previous.response_json;
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.equipment_action_requests(organization_id,facility_id,operation,idempotency_key,request_hash,created_by_user_id)
    VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::uuid) RETURNING id
  `, [context.organizationId, facilityId, operation, key, hash, actor.app_user_id]);
  const result = await work(inserted.rows[0].id);
  await client.query(`UPDATE hms.equipment_action_requests SET request_status='completed',response_json=$2::jsonb,completed_at=now() WHERE id=$1::uuid`, [inserted.rows[0].id, JSON.stringify(result)]);
  return result;
}

async function audit(client: PoolClient, context: EquipmentActorContext, action: string, entityType: string, entityId: string, oldValues: unknown, newValues: unknown, requestId?: string, reason?: string) {
  await writeAuditEvent(client, { organizationId: context.organizationId, authUserId: context.userId, action, entityType, entityId, oldValues, newValues, requestId, reason });
}

async function assertFacilityDepartment(client: PoolClient, context: EquipmentActorContext, facilityId: string, departmentId: string, locationId?: string | null) {
  const pair = await client.query(`SELECT 1 FROM hms.facilities f JOIN hms.departments d ON d.facility_id=f.id WHERE f.id=$1::uuid AND f.organization_id=$2::uuid AND f.active=true AND d.id=$3::uuid AND d.active=true`, [facilityId, context.organizationId, departmentId]);
  if (!pair.rowCount) throw new NotFoundError('Active facility and responsible department were not found in this organization and facility scope.');
  if (locationId) {
    const location = await client.query(`SELECT 1 FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid AND (department_id IS NULL OR department_id=$3::uuid)`, [locationId, facilityId, departmentId]);
    if (!location.rowCount) throw new ValidationError('Location must belong to the selected facility and department.');
  }
}

async function assertTechnicianAssignment(client:PoolClient,context:EquipmentActorContext,staffId:string,facilityId:string,departmentId:string){
  const result=await client.query(`SELECT 1 FROM hms.staff s JOIN hms.staff_department_assignments da ON da.staff_id=s.id AND da.active JOIN hms.departments d ON d.id=da.department_id WHERE s.id=$1::uuid AND s.organization_id=$2::uuid AND s.employment_status='active' AND d.facility_id=$3::uuid AND d.id=$4::uuid`,[staffId,context.organizationId,facilityId,departmentId]);
  if(!result.rowCount)throw new NotFoundError('Active technician assignment was not found in this organization, facility, and department.');
}

export async function findEquipmentScope(organizationId: string, assetId: string) {
  const result = await query<{ facility_id: string | null; department_id: string | null }>(`SELECT facility_id,department_id FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid`, [assetId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Equipment was not found in this organization.');
  return result.rows[0];
}

export async function findWorkOrderScope(organizationId: string, workOrderId: string) {
  const result = await query<{ facility_id: string | null; department_id: string | null }>(`
    SELECT COALESCE(am.facility_id,a.facility_id) AS facility_id, a.department_id AS department_id
    FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id
    WHERE am.id=$1::uuid AND am.organization_id=$2::uuid
  `, [workOrderId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Maintenance work order was not found in this organization.');
  return result.rows[0];
}

export async function registerEquipment(context: EquipmentActorContext, input: unknown, idempotencyKey: string | null) {
  const data = parse(registerEquipmentSchema, input, 'Invalid equipment registration data.');
  if (data.purchaseDate && data.warrantyExpiryDate && data.warrantyExpiryDate < data.purchaseDate) throw new ValidationError('Warranty expiry cannot precede purchase date.');
  return transaction(async (client) => idempotent(client, context, 'equipment.register', idempotencyKey, data, data.facilityId, async (requestId) => {
    const actor = await actorFor(client, context);
    await assertFacilityDepartment(client, context, data.facilityId, data.departmentId, data.locationId);
    const created = await client.query<DbRow>(`
      INSERT INTO hms.assets(organization_id,facility_id,asset_number,asset_type,name,manufacturer,model,serial_number,department_id,location_id,purchase_date,purchase_cost,warranty_expiry_date,expected_life_years,status,lifecycle_status,criticality,metadata,version,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9::uuid,$10::uuid,$11::date,$12::numeric,$13::date,$14::numeric,'active','registered',$15,$16::jsonb,1,$17::uuid,$18::uuid,$17::uuid,$18::uuid) RETURNING *
    `, [context.organizationId,data.facilityId,data.assetNumber,data.assetType,data.name,data.manufacturer??null,data.model??null,data.serialNumber??null,data.departmentId,data.locationId??null,data.purchaseDate??null,data.purchaseCost??null,data.warrantyExpiryDate??null,data.expectedLifeYears??null,data.criticality??null,JSON.stringify(data.metadata??{}),actor.staff_id,actor.app_user_id]);
    const row = created.rows[0];
    await client.query(`INSERT INTO hms.equipment_assignment_history(organization_id,asset_id,facility_id,to_facility_id,to_department_id,to_location_id,reason,asset_version,actor_staff_id,actor_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$3::uuid,$4::uuid,$5::uuid,'Equipment registration',1,$6::uuid,$7::uuid)`,[context.organizationId,row.id,data.facilityId,data.departmentId,data.locationId??null,actor.staff_id,actor.app_user_id]);
    await audit(client,context,'equipment.register','asset',String(row.id),null,row,requestId);
    return mapEquipment(row);
  }));
}

export async function listEquipment(context: EquipmentActorContext, input: unknown) {
  const data = parse(listEquipmentSchema,input,'Invalid equipment filters.');
  const where = ['a.organization_id=$1::uuid']; const params: unknown[] = [context.organizationId]; let i=2;
  for (const [key,column] of [['facilityId','a.facility_id'],['departmentId','a.department_id'],['lifecycleStatus','a.lifecycle_status'],['status','a.status']] as const) {
    const value = data[key]; if (value) { where.push(`${column}=$${i++}`); params.push(value); }
  }
  if (data.assetType) { where.push(`a.asset_type ILIKE $${i++}`); params.push(`%${data.assetType}%`); }
  if (data.criticality) { where.push(`a.criticality=$${i++}`); params.push(data.criticality); }
  if (data.locationId) { where.push(`a.location_id=$${i++}::uuid`); params.push(data.locationId); }
  if (data.assetNumber) { where.push(`a.asset_number ILIKE $${i++}`); params.push(`%${data.assetNumber}%`); }
  if (data.q) { where.push(`(a.name ILIKE $${i} OR a.asset_type ILIKE $${i} OR a.serial_number ILIKE $${i})`); params.push(`%${data.q}%`); i++; }
  const clause=where.join(' AND ');
  const count=await query<{ total:number }>(`SELECT count(*)::int AS total FROM hms.assets a WHERE ${clause}`,params);
  const rows=await query<DbRow>(`SELECT a.* FROM hms.assets a WHERE ${clause} ORDER BY a.name,a.asset_number LIMIT $${i} OFFSET $${i+1}`,[...params,data.limit,data.offset]);
  const summaryResult=await query<DbRow>(`SELECT count(*)::int AS total,count(*) FILTER (WHERE lifecycle_status='in_service')::int AS in_service,count(*) FILTER (WHERE lifecycle_status='out_of_service')::int AS out_of_service,count(*) FILTER (WHERE lifecycle_status='under_maintenance')::int AS under_maintenance,count(*) FILTER (WHERE lifecycle_status='return_review')::int AS return_review FROM hms.assets WHERE organization_id=$1::uuid AND ($2::uuid IS NULL OR facility_id=$2::uuid)`,[context.organizationId,data.facilityId??null]);
  const summary=Object.fromEntries(Object.entries(summaryResult.rows[0]??{}).map(([key,value])=>[camelKey(key),Number(value??0)]));
  return { items: rows.rows.map(mapEquipment), total:count.rows[0]?.total??0, limit:data.limit, offset:data.offset, summary };
}

export async function getEquipment(context: EquipmentActorContext, assetId: string) {
  const result=await query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid',[assetId,context.organizationId]);
  if(!result.rows[0]) throw new NotFoundError('Equipment was not found in this organization.');
  const history=await query<DbRow>('SELECT * FROM hms.equipment_assignment_history WHERE asset_id=$1::uuid AND organization_id=$2::uuid ORDER BY effective_at DESC',[assetId,context.organizationId]);
  const work=await query<DbRow>(`SELECT am.id,am.maintenance_type,am.workflow_status,am.created_at,am.completed_at,am.verified_at,am.cost,v.id AS latest_verification_id,v.decision AS latest_verification_decision FROM hms.asset_maintenance am LEFT JOIN LATERAL (SELECT id,decision FROM hms.asset_maintenance_verifications WHERE organization_id=am.organization_id AND asset_maintenance_id=am.id ORDER BY verified_at DESC,id DESC LIMIT 1) v ON true WHERE am.asset_id=$1::uuid AND am.organization_id=$2::uuid ORDER BY am.created_at DESC LIMIT 100`,[assetId,context.organizationId]);
  const requirements=await query<DbRow>(`SELECT id,record_type,requirement_name,configuration FROM hms.equipment_inspection_requirements WHERE organization_id=$1::uuid AND facility_id=$2::uuid AND active AND (asset_id=$3::uuid OR (asset_id IS NULL AND asset_type=$4)) ORDER BY requirement_name`,[context.organizationId,result.rows[0].facility_id,assetId,result.rows[0].asset_type]);
  const inspections=await query<DbRow>(`SELECT * FROM hms.equipment_inspections WHERE organization_id=$1::uuid AND asset_id=$2::uuid ORDER BY recorded_at DESC LIMIT 100`,[context.organizationId,assetId]);
  const auditHistory=await query<DbRow>(`SELECT id,action,entity_type,entity_id,old_values,new_values,reason,occurred_at AS created_at FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type='asset' AND entity_id=$2 ORDER BY occurred_at DESC LIMIT 100`,[context.organizationId,assetId]);
  const plans=await query(`SELECT count(*)::int AS configured FROM hms.asset_maintenance_plans WHERE organization_id=$1::uuid AND facility_id=$2::uuid AND active AND (asset_id=$3::uuid OR (asset_id IS NULL AND asset_type=$4)) AND interval_value IS NOT NULL AND interval_unit IS NOT NULL`,[context.organizationId,result.rows[0].facility_id,assetId,result.rows[0].asset_type]);
  const occurrences=await query<DbRow>(`SELECT o.*,p.maintenance_type,p.interval_value,p.interval_unit FROM hms.asset_maintenance_occurrences o JOIN hms.asset_maintenance_plans p ON p.id=o.plan_id AND p.organization_id=o.organization_id AND p.facility_id=o.facility_id WHERE o.organization_id=$1::uuid AND o.asset_id=$2::uuid ORDER BY o.due_at NULLS LAST,o.created_at DESC`,[context.organizationId,assetId]);
  return { ...mapEquipment(result.rows[0]), assignmentHistory:history.rows.map(toCamel), maintenanceHistory:work.rows.map(toCamel), inspectionRequirements:requirements.rows.map(toCamel), inspections:inspections.rows.map(toCamel), auditHistory:auditHistory.rows.map(toCamel), maintenanceOccurrences:occurrences.rows.map(toCamel), preventiveMaintenanceState:plans.rows[0]?.configured ? 'CONFIGURED' : 'NOT_CONFIGURED' };
}

export async function updateEquipment(context: EquipmentActorContext, assetId: string, input: unknown, idempotencyKey: string | null) {
  const data=parse(updateEquipmentSchema,input,'Invalid equipment update data.');
  return transaction(async(client)=>idempotent(client,context,'equipment.update',idempotencyKey,{assetId,...data},null,async(requestId)=>{
    const actor=await actorFor(client,context);
    const selected=await client.query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[assetId,context.organizationId]);
    const before=selected.rows[0]; if(!before) throw new NotFoundError('Equipment was not found in this organization.');
    if(Number(before.version)!==data.expectedVersion) throw new ConflictError('Equipment was updated by another user. Refresh and retry.');
    const fields:Record<string,string>={assetNumber:'asset_number',assetType:'asset_type',name:'name',manufacturer:'manufacturer',model:'model',serialNumber:'serial_number',purchaseDate:'purchase_date',purchaseCost:'purchase_cost',warrantyExpiryDate:'warranty_expiry_date',expectedLifeYears:'expected_life_years',criticality:'criticality',metadata:'metadata'};
    const sets:string[]=[]; const params:unknown[]=[assetId,context.organizationId,data.expectedVersion];
    for(const [key,column] of Object.entries(fields)){ if(data[key as keyof typeof data]!==undefined){ params.push(key==='metadata'?JSON.stringify(data[key as keyof typeof data]):data[key as keyof typeof data]); sets.push(`${column}=$${params.length}${key==='metadata'?'::jsonb':''}`); } }
    if(!sets.length) throw new ValidationError('No editable equipment fields were supplied.');
    const updated=await client.query<DbRow>(`UPDATE hms.assets SET ${sets.join(',')},version=version+1,updated_at=now(),updated_by_staff_id=$4::uuid,updated_by_user_id=$5::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$3 RETURNING *`,[...params,actor.staff_id,actor.app_user_id]);
    if(!updated.rows[0]) throw new ConflictError('Equipment version changed; refresh and retry.');
    await audit(client,context,'equipment.update','asset',assetId,before,updated.rows[0],requestId);
    return mapEquipment(updated.rows[0]);
  }));
}

export async function equipmentAction(context: EquipmentActorContext, assetId: string, action: string, input: unknown, idempotencyKey: string | null) {
  const data=parse(equipmentActionSchema,input,'Invalid equipment action data.');
  const operation=`equipment.${action}`;
  return transaction(async(client)=>idempotent(client,context,operation,idempotencyKey,{assetId,action,...data},data.facilityId??null,async(requestId)=>{
    const actor=await actorFor(client,context);
    const selected=await client.query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[assetId,context.organizationId]);
    const before=selected.rows[0]; if(!before) throw new NotFoundError('Equipment was not found in this organization.');
    if(Number(before.version)!==data.expectedVersion) throw new ConflictError('Equipment was updated by another user. Refresh and retry.');
    if(action==='relocate'){
      if(!data.facilityId||!data.departmentId||!String(data.reason??'').trim()) throw new ValidationError('Relocation requires a facility, responsible department, and reason.');
      await assertFacilityDepartment(client,context,data.facilityId,data.departmentId,data.locationId);
      const updated=await client.query<DbRow>(`UPDATE hms.assets SET facility_id=$3::uuid,department_id=$4::uuid,location_id=$5::uuid,version=version+1,updated_at=now(),updated_by_staff_id=$6::uuid,updated_by_user_id=$7::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$8 RETURNING *`,[assetId,context.organizationId,data.facilityId,data.departmentId,data.locationId??null,actor.staff_id,actor.app_user_id,data.expectedVersion]);
      const row=updated.rows[0];
      await client.query(`INSERT INTO hms.equipment_assignment_history(organization_id,asset_id,facility_id,from_facility_id,to_facility_id,from_department_id,to_department_id,from_location_id,to_location_id,reason,asset_version,actor_staff_id,actor_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::uuid,$10,$11,$12::uuid,$13::uuid)`,[context.organizationId,assetId,data.facilityId,before.facility_id,data.facilityId,before.department_id,data.departmentId,before.location_id,data.locationId??null,data.reason,row.version,actor.staff_id,actor.app_user_id]);
      await audit(client,context,'equipment.relocate','asset',assetId,before,row,requestId,data.reason??undefined);
      return mapEquipment(row);
    }
    if(action==='reconcile'){
      if(!data.facilityId||!data.departmentId) throw new ValidationError('Legacy reconciliation requires a facility and responsible department.');
      await assertFacilityDepartment(client,context,data.facilityId,data.departmentId,data.locationId);
    }
    let hasVerifiedWork=false;
    if(action==='return_to_service'){
      if(!data.verificationId)throw new ValidationError('Return to service requires the exact successful verification record.');
      const verified=await client.query(`
        SELECT 1
        FROM hms.asset_maintenance_verifications v
        JOIN hms.asset_maintenance am ON am.id=v.asset_maintenance_id AND am.organization_id=v.organization_id
        WHERE v.id=$1::uuid AND v.organization_id=$2::uuid AND v.facility_id=$3::uuid
          AND v.asset_maintenance_id IS NOT NULL AND am.asset_id=$4::uuid
          AND v.decision='verified' AND am.workflow_status IN ('verified','closed')
          AND NOT EXISTS (
            SELECT 1 FROM hms.asset_maintenance_verifications newer
            WHERE newer.organization_id=v.organization_id AND newer.asset_maintenance_id=v.asset_maintenance_id
              AND (newer.verified_at,newer.id)>(v.verified_at,v.id)
          )
      `,[data.verificationId,context.organizationId,before.facility_id,assetId]);
      hasVerifiedWork=Boolean(verified.rowCount);
      if(!hasVerifiedWork)throw new ConflictError('Return to service requires the latest successful verification for this equipment and facility.');
    } else if(data.verificationId) {
      throw new ValidationError('A verification reference is only valid when returning equipment to service.');
    }
    let target:string;
    try{target=resolveAssetTransition(String(before.lifecycle_status),action,{...data,hasVerifiedWork});}catch(error){normalizeRuleError(error);}
    if(action==='decommission'||action==='dispose'){
      const open=await client.query(`SELECT 1 FROM hms.asset_maintenance WHERE organization_id=$1::uuid AND asset_id=$2::uuid AND workflow_status IN ('reported','triaged','authorized','scheduled','in_progress','work_completed','returned_for_rework','verified') LIMIT 1`,[context.organizationId,assetId]);
      if(open.rowCount) throw new ConflictError('Equipment with open maintenance records cannot be decommissioned or disposed.');
    }
    const updated=await client.query<DbRow>(`UPDATE hms.assets SET lifecycle_status=$3,facility_id=CASE WHEN $7::boolean THEN $8::uuid ELSE facility_id END,department_id=CASE WHEN $7::boolean THEN $9::uuid ELSE department_id END,location_id=CASE WHEN $7::boolean THEN $10::uuid ELSE location_id END,version=version+1,updated_at=now(),updated_by_staff_id=$4::uuid,updated_by_user_id=$5::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$6 RETURNING *`,[assetId,context.organizationId,target!,actor.staff_id,actor.app_user_id,data.expectedVersion,action==='reconcile',data.facilityId??null,data.departmentId??null,data.locationId??null]);
    if(!updated.rows[0]) throw new ConflictError('Equipment version changed; refresh and retry.');
    if(action==='reconcile'){
      await client.query(`INSERT INTO hms.equipment_assignment_history(organization_id,asset_id,facility_id,from_facility_id,to_facility_id,from_department_id,to_department_id,from_location_id,to_location_id,reason,asset_version,actor_staff_id,actor_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::uuid,$10,$11,$12::uuid,$13::uuid)`,[context.organizationId,assetId,data.facilityId,before.facility_id,data.facilityId,before.department_id,data.departmentId,before.location_id,data.locationId??null,data.reason,updated.rows[0].version,actor.staff_id,actor.app_user_id]);
    }
    await audit(client,context,`equipment.${action}`,'asset',assetId,before,{...updated.rows[0],...(action==='return_to_service'?{verificationId:data.verificationId}: {})},requestId,data.reason??data.evidence??undefined);
    return mapEquipment(updated.rows[0]);
  }));
}

export async function createWorkOrder(context: EquipmentActorContext,input:unknown,idempotencyKey:string|null){
  const data=parse(createWorkOrderSchema,input,'Invalid maintenance report.');
  return transaction(async(client)=>idempotent(client,context,'maintenance.report',idempotencyKey,data,null,async(requestId)=>{
    const actor=await actorFor(client,context);
    const assetResult=await client.query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid FOR SHARE',[data.assetId,context.organizationId]);
    const asset=assetResult.rows[0];if(!asset)throw new NotFoundError('Equipment was not found in this organization.');
    if(!asset.facility_id||!asset.department_id)throw new ConflictError('Legacy equipment must be reconciled to a facility and department before maintenance can be reported.');
    if(['disposed','decommissioned'].includes(String(asset.lifecycle_status)))throw new ConflictError('Disposed or decommissioned equipment cannot receive new maintenance reports.');
    if(data.supplierId){const supplier=await client.query(`SELECT 1 FROM hms.suppliers WHERE id=$1::uuid AND organization_id=$2::uuid AND status='active'`,[data.supplierId,context.organizationId]);if(!supplier.rowCount)throw new NotFoundError('Active supplier was not found in this organization.');}
    if(data.reworkOfId){const prior=await client.query(`SELECT 1 FROM hms.asset_maintenance WHERE id=$1::uuid AND asset_id=$2::uuid AND organization_id=$3::uuid AND workflow_status IN ('work_completed','verified','closed','work_aborted')`,[data.reworkOfId,data.assetId,context.organizationId]);if(!prior.rowCount)throw new ValidationError('Rework must link to a completed, verified, closed, or aborted record for this equipment.');}
    let occurrence:DbRow|undefined;
    if(data.maintenanceOccurrenceId){const found=await client.query<DbRow>(`SELECT * FROM hms.asset_maintenance_occurrences WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid AND asset_id=$4::uuid FOR UPDATE`,[data.maintenanceOccurrenceId,context.organizationId,asset.facility_id,data.assetId]);occurrence=found.rows[0];if(!occurrence||occurrence.occurrence_status!=='planned'||!occurrence.due_at)throw new ConflictError('Preventive maintenance occurrence is unavailable or not configured.');}
    const inserted=await client.query<DbRow>(`INSERT INTO hms.asset_maintenance(asset_id,maintenance_type,status,findings,vendor_name,cost,organization_id,facility_id,workflow_status,version,created_by_staff_id,created_by_user_id,supplier_id,rework_of_id,request_id) VALUES($1::uuid,$2,'scheduled',$3,$4,$5,$6::uuid,$7::uuid,'reported',1,$8::uuid,$9::uuid,$10::uuid,$11::uuid,$12::uuid) RETURNING *`,[data.assetId,data.maintenanceType,data.findings??null,data.vendorName??null,data.cost??null,context.organizationId,asset.facility_id,actor.staff_id,actor.app_user_id,data.supplierId??null,data.reworkOfId??null,requestId]);
    if(occurrence) await client.query(`UPDATE hms.asset_maintenance_occurrences SET occurrence_status='work_order_created',asset_maintenance_id=$2::uuid WHERE id=$1::uuid AND occurrence_status='planned'`,[occurrence.id,inserted.rows[0].id]);
    await audit(client,context,'asset_maintenance.report','asset_maintenance',String(inserted.rows[0].id),null,inserted.rows[0],requestId);
    return mapWorkOrder(inserted.rows[0]);
  }));
}

export async function listWorkOrders(context:EquipmentActorContext,input:unknown){
  const data=parse(listWorkOrdersSchema,input,'Invalid maintenance filters.');
  const where=['am.organization_id=$1::uuid'];const params:unknown[]=[context.organizationId];let i=2;
  if(data.facilityId){where.push(`COALESCE(am.facility_id,a.facility_id)=$${i++}::uuid`);params.push(data.facilityId);}
  if(data.departmentId){where.push(`a.department_id=$${i++}::uuid`);params.push(data.departmentId);}
  if(data.assetId){where.push(`am.asset_id=$${i++}::uuid`);params.push(data.assetId);}
  if(data.status){where.push(`am.workflow_status=$${i++}`);params.push(data.status);}
  if(data.maintenanceType){where.push(`am.maintenance_type ILIKE $${i++}`);params.push(`%${data.maintenanceType}%`);}
  const clause=where.join(' AND ');
  const count=await query<{total:number}>(`SELECT count(*)::int AS total FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id WHERE ${clause}`,params);
  const rows=await query<DbRow>(`SELECT am.*,a.asset_number,a.name AS asset_name,a.lifecycle_status AS asset_lifecycle_status,a.department_id AS asset_department_id FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id WHERE ${clause} ORDER BY am.created_at DESC,am.id LIMIT $${i} OFFSET $${i+1}`,[...params,data.limit,data.offset]);
  const summaryResult=await query<DbRow>(`SELECT count(*)::int AS total,count(*) FILTER (WHERE am.workflow_status='reported')::int AS reported,count(*) FILTER (WHERE am.workflow_status='authorized')::int AS authorized,count(*) FILTER (WHERE am.workflow_status='in_progress')::int AS in_progress,count(*) FILTER (WHERE am.workflow_status='work_completed')::int AS awaiting_verification,(SELECT count(*)::int FROM hms.assets a2 WHERE a2.organization_id=$1::uuid AND ($2::uuid IS NULL OR a2.facility_id=$2::uuid) AND a2.lifecycle_status='return_review') AS return_service_pending,(SELECT count(*)::int FROM hms.asset_maintenance_occurrences o WHERE o.organization_id=$1::uuid AND ($2::uuid IS NULL OR o.facility_id=$2::uuid) AND o.occurrence_status='planned' AND o.due_at<now()) AS overdue FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id WHERE am.organization_id=$1::uuid AND ($2::uuid IS NULL OR COALESCE(am.facility_id,a.facility_id)=$2::uuid)`,[context.organizationId,data.facilityId??null]);
  const summary=Object.fromEntries(Object.entries(summaryResult.rows[0]??{}).map(([key,value])=>[camelKey(key),Number(value??0)]));
  return{items:rows.rows.map(mapWorkOrder),total:count.rows[0]?.total??0,limit:data.limit,offset:data.offset,summary};
}

export async function getWorkOrder(context:EquipmentActorContext,workOrderId:string){
  const row=await query<DbRow>(`SELECT am.*,a.asset_number,a.name AS asset_name,a.lifecycle_status AS asset_lifecycle_status,a.department_id AS asset_department_id FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id WHERE am.id=$1::uuid AND am.organization_id=$2::uuid`,[workOrderId,context.organizationId]);
  if(!row.rows[0])throw new NotFoundError('Maintenance work order was not found in this organization.');
  const history=await query<DbRow>(`SELECT id,action,entity_type,entity_id,old_values,new_values,reason,occurred_at AS created_at FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_id=$2 AND entity_type='asset_maintenance' ORDER BY occurred_at DESC`,[context.organizationId,workOrderId]);
  const verifications=await query<DbRow>(`SELECT * FROM hms.asset_maintenance_verifications WHERE organization_id=$1::uuid AND asset_maintenance_id=$2::uuid ORDER BY verified_at DESC,id DESC`,[context.organizationId,workOrderId]);
  const assignments=await query<DbRow>(`SELECT * FROM hms.asset_maintenance_assignment_history WHERE organization_id=$1::uuid AND asset_maintenance_id=$2::uuid ORDER BY assigned_at DESC,id DESC`,[context.organizationId,workOrderId]);
  return{...mapWorkOrder(row.rows[0]),history:history.rows.map(toCamel),verifications:verifications.rows.map(toCamel),assignmentHistory:assignments.rows.map(toCamel)};
}

export async function updateWorkOrder(context:EquipmentActorContext,workOrderId:string,input:unknown,idempotencyKey:string|null){
  const data=parse(updateWorkOrderSchema,input,'Invalid maintenance update.');
  return transaction(async(client)=>idempotent(client,context,'maintenance.update',idempotencyKey,{workOrderId,...data},null,async(requestId)=>{
    const selected=await client.query<DbRow>('SELECT * FROM hms.asset_maintenance WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[workOrderId,context.organizationId]);
    const before=selected.rows[0];if(!before)throw new NotFoundError('Maintenance work order was not found in this organization.');
    if(Number(before.version)!==data.expectedVersion)throw new ConflictError('Maintenance record was updated by another user. Refresh and retry.');
    if(isTerminalWorkOrder(String(before.workflow_status))||['work_completed','verified'].includes(String(before.workflow_status)))throw new ConflictError('Completed or terminal maintenance history is immutable.');
    if(data.supplierId){const supplier=await client.query(`SELECT 1 FROM hms.suppliers WHERE id=$1::uuid AND organization_id=$2::uuid AND status='active'`,[data.supplierId,context.organizationId]);if(!supplier.rowCount)throw new NotFoundError('Active supplier was not found in this organization.');}
    const map:Record<string,string>={maintenanceType:'maintenance_type',findings:'findings',vendorName:'vendor_name',supplierId:'supplier_id',cost:'cost',workPerformed:'work_performed'};const sets:string[]=[];const vals:unknown[]=[workOrderId,context.organizationId,data.expectedVersion];
    for(const [key,col] of Object.entries(map)){if(data[key as keyof typeof data]!==undefined){vals.push(data[key as keyof typeof data]);sets.push(`${col}=$${vals.length}${key==='supplierId'?'::uuid':''}`);}}
    const updated=await client.query<DbRow>(`UPDATE hms.asset_maintenance SET ${sets.join(',')},version=version+1,updated_at=now() WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$3 RETURNING *`,vals);
    if(!updated.rows[0])throw new ConflictError('Maintenance version changed; refresh and retry.');
    await audit(client,context,'asset_maintenance.update','asset_maintenance',workOrderId,before,updated.rows[0],requestId);
    return mapWorkOrder(updated.rows[0]);
  }));
}

const workPermission:Record<string,string>={triage:'asset_maintenance.update',assign:'asset_maintenance.update',authorize:'asset_maintenance.authorize',schedule:'asset_maintenance.update',start:'asset_maintenance.update',complete:'asset_maintenance.update',verify:'asset_maintenance.verify',rework:'asset_maintenance.update',close:'asset_maintenance.verify',reject:'asset_maintenance.authorize',cancel:'asset_maintenance.update',abort:'asset_maintenance.update'};
export function permissionForWorkOrderAction(action:string){const permission=workPermission[action];if(!permission)throw new ValidationError('Unsupported maintenance action.');return permission;}

export async function workOrderAction(context:EquipmentActorContext,workOrderId:string,action:string,input:unknown,idempotencyKey:string|null){
  const data=parse(workOrderActionSchema,input,'Invalid maintenance action data.');
  if(action==='verify'&&!data.decision)throw new ValidationError('Select whether the work is verified or returned for rework.');
  if(action!=='verify'&&data.decision!==undefined)throw new ValidationError('A verification decision is only valid for the verify action.');
  if(action==='assign'&&data.assignedTechnicianStaffId===undefined)throw new ValidationError('Choose a technician or explicitly clear the assignment.');
  if(action!=='assign'&&data.assignedTechnicianStaffId!==undefined)throw new ValidationError('Technician assignment must use the assign action.');
  return transaction(async(client)=>idempotent(client,context,`maintenance.${action}`,idempotencyKey,{workOrderId,action,...data},null,async(requestId)=>{
    const actor=await actorFor(client,context);const selected=await client.query<DbRow>('SELECT * FROM hms.asset_maintenance WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[workOrderId,context.organizationId]);
    const before=selected.rows[0];if(!before)throw new NotFoundError('Maintenance work order was not found in this organization.');
    if(Number(before.version)!==data.expectedVersion)throw new ConflictError('Maintenance record was updated by another user. Refresh and retry.');
    const assetResult=await client.query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE',[before.asset_id,context.organizationId]);
    const asset=assetResult.rows[0];if(!asset)throw new NotFoundError('Equipment was not found in this organization.');
    if(action==='assign'){
      if(!isAssignableWorkOrder(String(before.workflow_status)))throw new ConflictError('Technician assignment is closed after work starts or completion is recorded.');
      if(!String(data.reason??'').trim())throw new ValidationError('A reason is required for technician assignment changes.');
      const facilityId=String(before.facility_id??asset.facility_id??'');
      const departmentId=String(asset.department_id??'');
      if(!facilityId||!departmentId)throw new ConflictError('Legacy equipment must be reconciled before technician assignment.');
      if(data.assignedTechnicianStaffId)await assertTechnicianAssignment(client,context,data.assignedTechnicianStaffId,facilityId,departmentId);
      if((before.assigned_technician_staff_id??null)===(data.assignedTechnicianStaffId??null))throw new ConflictError('Choose a different technician assignment.');
      const updated=await client.query<DbRow>(`UPDATE hms.asset_maintenance SET assigned_technician_staff_id=$3::uuid,version=version+1,updated_at=now() WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$4 RETURNING *`,[workOrderId,context.organizationId,data.assignedTechnicianStaffId??null,data.expectedVersion]);
      if(!updated.rows[0])throw new ConflictError('Maintenance version changed; refresh and retry.');
      await client.query(`INSERT INTO hms.asset_maintenance_assignment_history(organization_id,facility_id,asset_maintenance_id,previous_technician_staff_id,assigned_technician_staff_id,reason,work_order_version,actor_staff_id,actor_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8::uuid,$9::uuid)`,[context.organizationId,facilityId,workOrderId,before.assigned_technician_staff_id??null,data.assignedTechnicianStaffId??null,data.reason,updated.rows[0].version,actor.staff_id,actor.app_user_id]);
      await audit(client,context,'asset_maintenance.assign','asset_maintenance',workOrderId,before,updated.rows[0],requestId,data.reason??undefined);
      return mapWorkOrder({...updated.rows[0],asset_number:asset.asset_number,asset_name:asset.name,asset_lifecycle_status:asset.lifecycle_status,asset_department_id:asset.department_id});
    }
    const workPerformed=data.workPerformed??before.work_performed;
    let transition:{status:string;decision?:string};
    try{transition=resolveWorkOrderTransition(String(before.workflow_status),action,{...data,workPerformed});}catch(error){normalizeRuleError(error);}
    const next=transition!.status;
    if(action==='verify'&&String(before.assigned_technician_staff_id??'')===actor.staff_id)throw new ForbiddenError('The assigned technician cannot verify their own completed work.');
    if(['start','complete','abort','rework'].includes(action)&&(!before.assigned_technician_staff_id||String(before.assigned_technician_staff_id)!==actor.staff_id))throw new ForbiddenError('Only the assigned technician may execute this maintenance action.');
    if(action==='start'&& !['in_service','out_of_service'].includes(String(asset.lifecycle_status)))throw new ConflictError('Equipment must be in service or explicitly out of service before maintenance starts.');
    if(action==='rework'&&asset.lifecycle_status!=='under_maintenance')throw new ConflictError('Equipment must remain under maintenance while work is returned for rework.');
    if(action==='schedule'&&!data.scheduledAt)throw new ValidationError('A schedule date is required for scheduled maintenance.');
    const statusMap:Record<string,string>={reported:'scheduled',triaged:'scheduled',authorized:'scheduled',scheduled:'scheduled',in_progress:'in_progress',work_completed:'completed',returned_for_rework:'in_progress',verified:'completed',closed:'completed',rejected:'cancelled',cancelled:'cancelled',work_aborted:'cancelled'};
    const update=await client.query<DbRow>(`UPDATE hms.asset_maintenance SET workflow_status=$3,status=$4,version=version+1,updated_at=now(),scheduled_at=CASE WHEN $3='scheduled' THEN $5::timestamptz ELSE scheduled_at END,started_at=CASE WHEN $15::boolean THEN now() WHEN $3='in_progress' THEN COALESCE(started_at,now()) ELSE started_at END,completed_at=CASE WHEN $3='work_completed' THEN now() ELSE completed_at END,findings=CASE WHEN $6::boolean THEN $7 ELSE findings END,work_performed=CASE WHEN $8::boolean THEN $9 ELSE work_performed END,cost=CASE WHEN $10::boolean THEN $11::numeric ELSE cost END,authorized_by_staff_id=CASE WHEN $3='authorized' THEN $12::uuid ELSE authorized_by_staff_id END,authorized_by_user_id=CASE WHEN $3='authorized' THEN $13::uuid ELSE authorized_by_user_id END,verified_by_staff_id=CASE WHEN $3='verified' THEN $12::uuid ELSE verified_by_staff_id END,verified_by_user_id=CASE WHEN $3='verified' THEN $13::uuid ELSE verified_by_user_id END,verified_at=CASE WHEN $3='verified' THEN now() ELSE verified_at END,closed_by_staff_id=CASE WHEN $3='closed' THEN $12::uuid ELSE closed_by_staff_id END,closed_at=CASE WHEN $3='closed' THEN now() ELSE closed_at END WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$14 RETURNING *`,[workOrderId,context.organizationId,next,statusMap[next],data.scheduledAt??null,data.findings!==undefined,data.findings??null,data.workPerformed!==undefined,data.workPerformed??null,data.cost!==undefined,data.cost??null,actor.staff_id,actor.app_user_id,data.expectedVersion,action==='rework']);
    if(!update.rows[0])throw new ConflictError('Maintenance version changed; refresh and retry.');
    let verificationId:string|undefined;
    if(action==='verify'){
      const decision=transition!.decision!;
      const verification=await client.query<{id:string}>(`INSERT INTO hms.asset_maintenance_verifications(organization_id,facility_id,asset_maintenance_id,decision,reason,evidence,expected_work_order_version,result_work_order_version,verifier_staff_id,verifier_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9::uuid,$10::uuid) RETURNING id`,[context.organizationId,before.facility_id??asset.facility_id,workOrderId,decision,data.reason??null,data.evidence,data.expectedVersion,update.rows[0].version,actor.staff_id,actor.app_user_id]);
      verificationId=verification.rows[0].id;
    }
    let updatedAsset:DbRow|undefined;
    if(action==='start'||(action==='verify'&&next==='verified')){
      const newState=action==='start'?'under_maintenance':'return_review';
      const from=String(asset.lifecycle_status);
      if(action==='start'&&['in_service','out_of_service'].includes(from)||action==='verify'&&from==='under_maintenance'){
        const changed=await client.query<DbRow>(`UPDATE hms.assets SET lifecycle_status=$3,version=version+1,updated_at=now(),updated_by_staff_id=$4::uuid,updated_by_user_id=$5::uuid WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$6 RETURNING *`,[String(asset.id),context.organizationId,newState,actor.staff_id,actor.app_user_id,Number(asset.version)]);
        if(!changed.rows[0])throw new ConflictError('Equipment version changed; retry the maintenance action.');
        updatedAsset=changed.rows[0];
        await audit(client,context,`equipment.${action==='start'?'begin_maintenance':'begin_return_review'}`,'asset',String(asset.id),asset,updatedAsset,requestId,data.reason??data.evidence??undefined);
      }
    }
    await audit(client,context,`asset_maintenance.${action}`,'asset_maintenance',workOrderId,before,{...update.rows[0],verificationId,verificationDecision:transition!.decision,assetLifecycleStatus:updatedAsset?.lifecycle_status??asset.lifecycle_status},requestId,data.reason??data.evidence??undefined);
    return mapWorkOrder({...update.rows[0],asset_lifecycle_status:updatedAsset?.lifecycle_status??asset.lifecycle_status,asset_department_id:asset.department_id,asset_number:asset.asset_number,asset_name:asset.name});
  }));
}

export async function createInspectionRecord(context:EquipmentActorContext,input:unknown,idempotencyKey:string|null){
  const data=parse(inspectionRecordSchema,input,'Invalid equipment inspection record.');
  return transaction(async(client)=>idempotent(client,context,'equipment.inspection.record',idempotencyKey,data,null,async(requestId)=>{
    const actor=await actorFor(client,context);const asset=await client.query<DbRow>('SELECT * FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid FOR SHARE',[data.assetId,context.organizationId]);if(!asset.rows[0])throw new NotFoundError('Equipment was not found in this organization.');
    if(data.requirementId){const requirement=await client.query<{record_type:string}>(`SELECT record_type FROM hms.equipment_inspection_requirements WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid AND active AND (asset_id=$4::uuid OR (asset_id IS NULL AND asset_type=$5))`,[data.requirementId,context.organizationId,asset.rows[0].facility_id,data.assetId,asset.rows[0].asset_type]);if(!requirement.rows[0])throw new NotFoundError('Inspection requirement was not found for this equipment and facility.');if(requirement.rows[0].record_type!==data.recordType)throw new ValidationError('Inspection record type must match its configured requirement.');}
    const inserted=await client.query<DbRow>(`INSERT INTO hms.equipment_inspections(organization_id,facility_id,asset_id,requirement_id,record_type,evidence,notes,recorded_by_staff_id,finalized,finalized_by_staff_id,finalized_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::jsonb,$7,$8::uuid,true,$8::uuid,now()) RETURNING *`,[context.organizationId,asset.rows[0].facility_id,data.assetId,data.requirementId??null,data.recordType,JSON.stringify(data.evidence??{}),data.notes??null,actor.staff_id]);
    await audit(client,context,'equipment.inspection.record','equipment_inspection',String(inserted.rows[0].id),null,inserted.rows[0],requestId);
    return toCamel(inserted.rows[0]);
  }));
}

export async function listInspectionRecords(context:EquipmentActorContext,assetId:string){
  const result=await query<DbRow>(`SELECT * FROM hms.equipment_inspections WHERE organization_id=$1::uuid AND asset_id=$2::uuid ORDER BY recorded_at DESC LIMIT 100`,[context.organizationId,assetId]);return result.rows.map(toCamel);
}

export async function createMaintenancePlan(context:EquipmentActorContext,input:unknown,idempotencyKey:string|null){
  const data=parse(maintenancePlanSchema,input,'Invalid preventive maintenance configuration.');
  return transaction(async(client)=>idempotent(client,context,'maintenance.plan.create',idempotencyKey,data,data.facilityId,async(requestId)=>{
    const actor=await actorFor(client,context);
    if(data.departmentId) await assertFacilityDepartment(client,context,data.facilityId,data.departmentId);
    else { const facility=await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid AND active',[data.facilityId,context.organizationId]);if(!facility.rowCount)throw new NotFoundError('Active facility was not found in this organization.'); }
    if(data.assetId){const asset=await client.query<{facility_id:string;department_id:string|null;lifecycle_status:string}>('SELECT facility_id,department_id,lifecycle_status FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid',[data.assetId,context.organizationId]);if(!asset.rows[0]||asset.rows[0].facility_id!==data.facilityId||(data.departmentId&&asset.rows[0].department_id!==data.departmentId))throw new NotFoundError('Equipment was not found in this facility and department.');if(['legacy_review','decommissioned','disposed'].includes(asset.rows[0].lifecycle_status))throw new ConflictError('Legacy or retired equipment must not receive preventive maintenance occurrences.');}
    const inserted=await client.query<DbRow>(`INSERT INTO hms.asset_maintenance_plans(organization_id,facility_id,department_id,asset_id,asset_type,maintenance_type,interval_value,interval_unit,first_due_at,active,version,created_by_staff_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9::timestamptz,$10,1,$11::uuid) RETURNING *`,[context.organizationId,data.facilityId,data.departmentId??null,data.assetId??null,data.assetType??null,data.maintenanceType,data.intervalValue??null,data.intervalUnit??null,data.firstDueAt??null,data.active??true,actor.staff_id]);
    if(data.intervalValue&&data.firstDueAt){const assets=data.assetId?[data.assetId]:(await client.query<{id:string}>(`SELECT id FROM hms.assets WHERE organization_id=$1::uuid AND facility_id=$2::uuid AND asset_type=$3 AND lifecycle_status NOT IN ('legacy_review','decommissioned','disposed') AND ($4::uuid IS NULL OR department_id=$4::uuid)`,[context.organizationId,data.facilityId,data.assetType,data.departmentId??null])).rows.map((row)=>row.id);for(const assetId of assets)await client.query(`INSERT INTO hms.asset_maintenance_occurrences(organization_id,facility_id,plan_id,asset_id,due_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::timestamptz) ON CONFLICT(plan_id,asset_id,due_at) DO NOTHING`,[context.organizationId,data.facilityId,inserted.rows[0].id,assetId,data.firstDueAt]);}
    await audit(client,context,'asset_maintenance.plan.create','asset_maintenance_plan',String(inserted.rows[0].id),null,inserted.rows[0],requestId);
    return {...toCamel(inserted.rows[0]) as object,configurationState:data.intervalValue?'CONFIGURED':'NOT_CONFIGURED'};
  }));
}

export async function listMaintenancePlans(context:EquipmentActorContext,facilityId:string){
  const result=await query<DbRow>(`SELECT * FROM hms.asset_maintenance_plans WHERE organization_id=$1::uuid AND facility_id=$2::uuid ORDER BY active DESC,maintenance_type,id`,[context.organizationId,facilityId]);
  return result.rows.map((row)=>({...toCamel(row) as object,configurationState:row.interval_value?'CONFIGURED':'NOT_CONFIGURED'}));
}

export async function createInspectionRequirement(context:EquipmentActorContext,input:unknown,idempotencyKey:string|null){
  const data=parse(inspectionRequirementSchema,input,'Invalid inspection or calibration configuration.');
  return transaction(async(client)=>idempotent(client,context,'equipment.inspection.requirement.create',idempotencyKey,data,data.facilityId,async(requestId)=>{
    const actor=await actorFor(client,context);const facility=await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid AND active',[data.facilityId,context.organizationId]);if(!facility.rowCount)throw new NotFoundError('Active facility was not found in this organization.');
    if(data.assetId){const asset=await client.query('SELECT 1 FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid',[data.assetId,context.organizationId,data.facilityId]);if(!asset.rowCount)throw new NotFoundError('Equipment was not found in this facility.');}
    const inserted=await client.query<DbRow>(`INSERT INTO hms.equipment_inspection_requirements(organization_id,facility_id,asset_id,asset_type,record_type,requirement_name,configuration,active,version,created_by_staff_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::jsonb,$8,1,$9::uuid) RETURNING *`,[context.organizationId,data.facilityId,data.assetId??null,data.assetType??null,data.recordType,data.requirementName,JSON.stringify(data.configuration??{}),data.active??true,actor.staff_id]);
    await audit(client,context,'equipment.inspection.requirement.create','equipment_inspection_requirement',String(inserted.rows[0].id),null,inserted.rows[0],requestId);
    return toCamel(inserted.rows[0]);
  }));
}

export async function listInspectionRequirements(context:EquipmentActorContext,facilityId:string){
  const result=await query<DbRow>(`SELECT * FROM hms.equipment_inspection_requirements WHERE organization_id=$1::uuid AND facility_id=$2::uuid ORDER BY active DESC,record_type,requirement_name,id`,[context.organizationId,facilityId]);return result.rows.map(toCamel);
}

export async function listMaintenanceTechnicians(context:EquipmentActorContext,facilityId:string,departmentId:string){
  const result=await query<DbRow>(`SELECT DISTINCT s.id,COALESCE(s.display_name,concat_ws(' ',s.first_name,s.last_name)) AS display_name,s.professional_title FROM hms.staff s JOIN hms.staff_department_assignments da ON da.staff_id=s.id AND da.active JOIN hms.departments d ON d.id=da.department_id WHERE s.organization_id=$1::uuid AND s.employment_status='active' AND d.facility_id=$2::uuid AND d.id=$3::uuid ORDER BY display_name,s.id`,[context.organizationId,facilityId,departmentId]);return result.rows.map(toCamel);
}

export function sha256(value: string) { return createHash('sha256').update(value).digest('hex'); }
