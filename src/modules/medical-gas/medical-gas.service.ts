import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { GasValidationError, asChecklist, checkChecklist, checkChecklistCode, checkCode, checkProcedureVersion, checkDescription, checkName, checkObservedValues, checkOptionalCode } from './medical-gas-validation';
import { query, transaction } from '@/lib/database';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  assertComponentTransition,
  assertCylinderTransition,
  assertFaultTransition,
  assertSystemTransition,
  expectedVersion,
  hashRequest,
  validateIdempotencyKey,
} from './medical-gas.rules.mjs';

type Scope = Pick<AuthContext, 'organizationId' | 'userId'>;
type Actor = { appUserId: string; staffId: string };
type Row = Record<string, unknown>;
type Outcome = { id: string; resourceType: string; [key: string]: unknown };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const resourceTables = {
  service: 'medical_gas_facility_services',
  system: 'medical_gas_systems',
  component: 'medical_gas_components',
  template: 'medical_gas_inspection_templates',
  inspection: 'medical_gas_inspections',
  fault: 'medical_gas_faults',
  maintenance: 'medical_gas_maintenance_links',
  cylinder: 'gas_cylinders',
} as const;
type ResourceKind = keyof typeof resourceTables;

/** Runs a medical-gas input rule; its message becomes a 400 validation error. */
function rule<T>(check: () => T): T {
  try { return check(); } catch (error) { if (error instanceof GasValidationError) throw new ValidationError(error.message); throw error; }
}
function obj(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('A JSON object is required.');
  return value as Row;
}
function keys(value: Row, allowed: string[]) {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) throw new ValidationError(`Unsupported fields: ${extra.join(', ')}.`);
}
function uuid(value: unknown, name: string, required = false): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ValidationError(`${name} is required.`);
    return null;
  }
  if (typeof value !== 'string' || !ID.test(value)) throw new ValidationError(`${name} must be a valid UUID.`);
  return value;
}
function text(value: unknown, name: string, max: number, required = false): string | null {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(`${name} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw new ValidationError(`${name} must be text.`);
  const result = value.trim();
  if ((!result && required) || result.length > max) throw new ValidationError(`${name} must be non-empty and at most ${max} characters.`);
  return result || null;
}
function jsonObject(value: unknown, name: string, fallback: Row = {}) {
  if (value === undefined) return fallback;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError(`${name} must be a JSON object.`);
  return value as Row;
}
function date(value: unknown, name: string): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new ValidationError(`${name} must be a valid date/time.`);
  return parsed;
}
function version(value: unknown) {
  try { return expectedVersion(value); }
  catch (error) { throw new ValidationError(error instanceof Error ? error.message : 'expectedVersion is invalid.'); }
}
function camel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camel);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), camel(child)]));
}
function row(value: Row | undefined) { return value ? camel(value) as Row : null; }

async function assertFacility(client: PoolClient, scope: Scope, facilityId: string) {
  const found = await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid', [facilityId, scope.organizationId]);
  if (!found.rowCount) throw new NotFoundError('Facility was not found in this organization.');
}
async function actorFor(client: PoolClient, scope: Scope): Promise<Actor> {
  const found = await client.query<{ app_user_id: string; staff_id: string }>(`
    SELECT u.id AS app_user_id,s.id AS staff_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2::uuid
    WHERE u.auth_user_id=$1::uuid AND u.status='active' AND s.employment_status='active'
      AND (s.termination_date IS NULL OR s.termination_date>current_date)
    ORDER BY s.updated_at DESC,s.id LIMIT 2
  `, [scope.userId, scope.organizationId]);
  if (found.rows.length !== 1) throw new NotFoundError('The authenticated account must have one active staff identity in this organization.');
  return { appUserId: found.rows[0].app_user_id, staffId: found.rows[0].staff_id };
}
async function audit(client: PoolClient, scope: Scope, actor: Actor, operation: string, entityType: string, result: Outcome, requestId: string, oldValues?: Row, newValues?: Row, reason?: string) {
  await writeAuditEvent(client, {
    organizationId: scope.organizationId,
    authUserId: scope.userId,
    action: operation,
    entityType,
    entityId: result.id,
    oldValues: oldValues ? { ...oldValues } : undefined,
    newValues: { ...(newValues ?? result), actorStaffId: actor.staffId },
    reason,
    requestId,
  });
}
async function beginAction(client: PoolClient, scope: Scope, actor: Actor, facilityId: string, operation: string, key: string, request: unknown) {
  if (!validateIdempotencyKey(key)) throw new ValidationError('Idempotency-Key must contain 8 to 200 characters.');
  const requestHash = hashRequest({ facilityId, operation, request });
  const trimmed = key.trim();
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${scope.organizationId}:${actor.appUserId}:${operation}:${trimmed}`]);
  const existing = await client.query<{ id: string; request_hash: string; status: string; outcome: Outcome | null }>(`
    SELECT id,request_hash,status,outcome FROM hms.medical_gas_action_requests
    WHERE organization_id=$1::uuid AND actor_user_id=$2::uuid AND operation=$3 AND idempotency_key=$4 FOR UPDATE
  `, [scope.organizationId, actor.appUserId, operation, trimmed]);
  if (existing.rowCount) {
    const prior = existing.rows[0];
    if (prior.request_hash !== requestHash) throw new ConflictError('Idempotency-Key was already used with a different request.');
    if (prior.status === 'completed' && prior.outcome) return { id: prior.id, replay: prior.outcome };
    throw new ConflictError('This idempotent action is already in progress.');
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.medical_gas_action_requests(organization_id,facility_id,actor_user_id,operation,idempotency_key,request_hash)
    VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) RETURNING id
  `, [scope.organizationId, facilityId, actor.appUserId, operation, trimmed, requestHash]);
  return { id: inserted.rows[0].id, replay: null };
}
async function completeAction(client: PoolClient, id: string, outcome: Outcome) {
  await client.query(`UPDATE hms.medical_gas_action_requests SET status='completed',outcome=$2::jsonb,resource_type=$3,resource_id=$4::uuid,completed_at=now() WHERE id=$1::uuid AND status='pending'`, [id, JSON.stringify(outcome), outcome.resourceType, outcome.id]);
}
async function mutate(scope: Scope, facilityId: string, key: string, operation: string, request: unknown, fn: (client: PoolClient, actor: Actor, actionId: string) => Promise<Outcome>) {
  try {
    return await transaction(async (client) => {
      await assertFacility(client, scope, facilityId);
      const actor = await actorFor(client, scope);
      const action = await beginAction(client, scope, actor, facilityId, operation, key, request);
      if (action.replay) return action.replay;
      const result = await fn(client, actor, action.id);
      await completeAction(client, action.id, result);
      return result;
    });
  } catch (error) {
    if (error instanceof ConflictError || error instanceof ValidationError || error instanceof NotFoundError) throw error;
    if (error && typeof error === 'object' && 'code' in error) {
      const code = String((error as { code?: unknown }).code);
      if (code === '23505') throw new ConflictError('A record with this scoped identifier already exists.');
      if (code === '23503') throw new ValidationError('A referenced record is not available in this facility and organization.');
      if (code === '23514' || code === '22P02') throw new ValidationError('A supplied value is invalid for the Medical Gas workflow.');
      if (code === '55000') throw new ConflictError('The Medical Gas history record is immutable.');
    }
    throw error;
  }
}
export async function facilityForResource(organizationId: string, kind: ResourceKind, id: string): Promise<string | null> {
  const table = resourceTables[kind];
  const found = await query<{ facility_id: string }>(`SELECT facility_id FROM hms.${table} WHERE id=$1::uuid AND organization_id=$2::uuid LIMIT 1`, [id, organizationId]);
  return found.rows[0]?.facility_id ?? null;
}

export async function getMedicalGasSnapshot(scope: Scope, facilityId: string) {
  await assertFacilityOnPool(scope, facilityId);
  const [services, systems, components, templates, inspections, faults, cylinders, maintenance] = await Promise.all([
    query<Row>('SELECT * FROM hms.medical_gas_facility_services WHERE organization_id=$1::uuid AND facility_id=$2::uuid ORDER BY service_name,id', [scope.organizationId, facilityId]),
    query<Row>(`SELECT s.*,fs.service_code,fs.service_name,fs.service_kind,
      (SELECT i.finalized_at FROM hms.medical_gas_inspections i WHERE i.system_id=s.id AND i.status='finalized' ORDER BY i.finalized_at DESC,i.id DESC LIMIT 1) AS last_finalized_at,
      (SELECT i.outcome FROM hms.medical_gas_inspections i WHERE i.system_id=s.id AND i.status='finalized' ORDER BY i.finalized_at DESC,i.id DESC LIMIT 1) AS last_outcome
      FROM hms.medical_gas_systems s JOIN hms.medical_gas_facility_services fs ON fs.id=s.service_id
      WHERE s.organization_id=$1::uuid AND s.facility_id=$2::uuid ORDER BY fs.service_name,s.system_name,s.id`, [scope.organizationId, facilityId]),
    query<Row>('SELECT * FROM hms.medical_gas_components WHERE organization_id=$1::uuid AND facility_id=$2::uuid ORDER BY engineering_identifier NULLS LAST,id LIMIT 500', [scope.organizationId, facilityId]),
    query<Row>('SELECT * FROM hms.medical_gas_inspection_templates WHERE organization_id=$1::uuid AND facility_id=$2::uuid ORDER BY template_name,revision DESC,id LIMIT 200', [scope.organizationId, facilityId]),
    query<Row>(`SELECT i.*,s.system_name,c.engineering_identifier AS component_identifier FROM hms.medical_gas_inspections i
      JOIN hms.medical_gas_systems s ON s.id=i.system_id LEFT JOIN hms.medical_gas_components c ON c.id=i.component_id
      WHERE i.organization_id=$1::uuid AND i.facility_id=$2::uuid ORDER BY i.performed_at DESC,i.id DESC LIMIT 200`, [scope.organizationId, facilityId]),
    query<Row>(`SELECT f.*,s.system_name,c.engineering_identifier AS component_identifier,am.status AS maintenance_status
      FROM hms.medical_gas_faults f JOIN hms.medical_gas_systems s ON s.id=f.system_id
      LEFT JOIN hms.medical_gas_components c ON c.id=f.component_id
      LEFT JOIN hms.asset_maintenance am ON am.id=f.maintenance_id
      WHERE f.organization_id=$1::uuid AND f.facility_id=$2::uuid ORDER BY f.observed_at DESC,f.id DESC LIMIT 200`, [scope.organizationId, facilityId]),
    query<Row>(`SELECT gc.*,gt.code AS gas_type_code,gt.name AS gas_type_name,l.name AS current_location_name
      FROM hms.gas_cylinders gc JOIN hms.gas_types gt ON gt.id=gc.gas_type_id
      LEFT JOIN hms.locations l ON l.id=gc.current_location_id AND l.facility_id=gc.facility_id
      WHERE gc.organization_id=$1::uuid AND gc.facility_id=$2::uuid ORDER BY gc.cylinder_number,gc.id LIMIT 500`, [scope.organizationId, facilityId]),
    query<Row>(`SELECT ml.*,am.status AS work_status,am.maintenance_type AS work_type,am.scheduled_at AS work_scheduled_at,
      s.system_name,c.engineering_identifier AS component_identifier
      FROM hms.medical_gas_maintenance_links ml JOIN hms.medical_gas_systems s ON s.id=ml.system_id
      LEFT JOIN hms.medical_gas_components c ON c.id=ml.component_id
      LEFT JOIN hms.asset_maintenance am ON am.id=ml.asset_maintenance_id
      WHERE ml.organization_id=$1::uuid AND ml.facility_id=$2::uuid ORDER BY ml.linked_at DESC,ml.id DESC LIMIT 200`, [scope.organizationId, facilityId]),
  ]);
  return {
    facilityId,
    configurationState: services.rowCount ? 'CONFIGURED' : 'NOT CONFIGURED',
    services: services.rows.map((item) => row(item)),
    systems: systems.rows.map((item) => row(item)),
    components: components.rows.map((item) => row(item)),
    templates: templates.rows.map((item) => row(item)),
    inspections: inspections.rows.map((item) => row(item)),
    faults: faults.rows.map((item) => row(item)),
    cylinders: cylinders.rows.map((item) => row(item)),
    maintenance: maintenance.rows.map((item) => row(item)),
  };
}
async function assertFacilityOnPool(scope: Scope, facilityId: string) {
  const found = await query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid', [facilityId, scope.organizationId]);
  if (!found.rowCount) throw new NotFoundError('Facility was not found in this organization.');
}

export async function createService(scope: Scope, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['facilityId','serviceCode','serviceName','serviceKind','gasTypeId','engineeringReference','notes']);
  const facilityId = uuid(body.facilityId, 'facilityId', true)!;
  const serviceCode = rule(() => checkCode(body.serviceCode, 'Service code'));
  const serviceName = rule(() => checkName(body.serviceName, 'Service name'));
  const serviceKind = text(body.serviceKind, 'serviceKind', 30, true)!;
  if (!['medical_gas','vacuum','agss','other'].includes(serviceKind)) throw new ValidationError('serviceKind is not supported.');
  const gasTypeId = uuid(body.gasTypeId, 'gasTypeId');
  if (serviceKind === 'medical_gas' && !gasTypeId) throw new ValidationError('A facility-approved gas type is required for a medical_gas service.');
  const engineeringReference = text(body.engineeringReference, 'engineeringReference', 500);
  const notes = text(body.notes, 'notes', 4000);
  return mutate(scope, facilityId, key, 'medical_gas.service.create', { serviceCode, serviceName, serviceKind, gasTypeId, engineeringReference, notes }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_facility_services
      (organization_id,facility_id,service_code,service_name,service_kind,gas_type_id,engineering_reference,notes,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,$7,$8,$9::uuid,$10::uuid,$9::uuid,$10::uuid) RETURNING *`,
    [scope.organizationId,facilityId,serviceCode,serviceName,serviceKind,gasTypeId,engineeringReference,notes,actor.staffId,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_service' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.service.create', 'medical_gas_service', result, actionId);
    return result;
  });
}

export async function verifyService(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','verificationReference','reason']);
  const expected = version(body.expectedVersion);
  const verificationReference = text(body.verificationReference, 'verificationReference', 1000, true)!;
  const reason = text(body.reason, 'reason', 2000, true)!;
  return mutate(scope, facilityId, key, 'medical_gas.service.verify', { id, expected, verificationReference, reason }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_facility_services WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas service was not found.');
    checkVersion(current.version, expected);
    if (current.verification_state === 'verified') throw new ConflictError('Medical Gas service is already verified.');
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_facility_services SET verification_state='verified',verification_reference=$4,
      verified_at=now(),verified_by_staff_id=$5::uuid,version=version+1,updated_by_staff_id=$5::uuid,updated_by_user_id=$6::uuid,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,verificationReference,actor.staffId,actor.appUserId]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_service' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.service.verify', 'medical_gas_service', result, actionId, current, { verificationReference, ...result }, reason);
    return result;
  });
}

export async function createSystem(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['serviceId','assetId','systemName','systemRole','sourceType','engineeringIdentifier','documentationReference','locationId','locationLabel','notes']);
  const serviceId = uuid(body.serviceId, 'serviceId', true)!;
  const assetId = uuid(body.assetId, 'assetId');
  const systemName = rule(() => checkName(body.systemName, 'System name'));
  const systemRole = text(body.systemRole, 'systemRole', 120);
  const sourceType = text(body.sourceType, 'sourceType', 120);
  const engineeringIdentifier = rule(() => checkOptionalCode(body.engineeringIdentifier, 'Equipment tag'));
  const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  const locationId = uuid(body.locationId, 'locationId');
  const locationLabel = text(body.locationLabel, 'locationLabel', 200);
  const notes = text(body.notes, 'notes', 4000);
  return mutate(scope, facilityId, key, 'medical_gas.system.create', { serviceId, assetId, systemName, systemRole, sourceType, engineeringIdentifier, documentationReference, locationId, locationLabel, notes }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_systems
      (organization_id,facility_id,service_id,asset_id,system_name,system_role,source_type,engineering_identifier,documentation_reference,location_id,location_label,notes,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10::uuid,$11,$12,$13::uuid,$14::uuid,$13::uuid,$14::uuid) RETURNING *`,
    [scope.organizationId,facilityId,serviceId,assetId,systemName,systemRole,sourceType,engineeringIdentifier,documentationReference,locationId,locationLabel,notes,actor.staffId,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_system' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.system.create', 'medical_gas_system', result, actionId);
    return result;
  });
}
function checkVersion(actual: unknown, expected: number) {
  if (Number(actual) !== expected) throw new ConflictError('The record changed since it was loaded. Refresh and retry.');
}

export async function transitionSystem(scope: Scope, facilityId: string, id: string, action: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','reason','documentationReference']);
  const expected = version(body.expectedVersion);
  const reason = text(body.reason, 'reason', 2000, true)!;
  const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  const targetByAction: Record<string,string> = { activate: 'active', 'take-out-of-service': 'out_of_service', 'start-maintenance': 'maintenance', isolate: 'isolated', decommission: 'decommissioned' };
  const target = targetByAction[action]; if (!target) throw new ValidationError('System action is not supported.');
  if (target === 'active' && !documentationReference) throw new ValidationError('A commissioning or return-to-service evidence reference is required to record activation.');
  return mutate(scope, facilityId, key, `medical_gas.system.${action}`, { id, expected, reason, documentationReference }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_systems WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas system was not found.');
    checkVersion(current.version, expected);
    if (target === 'active') {
      const service = await client.query<{ verification_state: string }>('SELECT verification_state FROM hms.medical_gas_facility_services WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR SHARE', [current.service_id,scope.organizationId,facilityId]);
      if (service.rows[0]?.verification_state !== 'verified') throw new ConflictError('The facility service must be explicitly verified before recording an active system state.');
    }
    try { assertSystemTransition(String(current.operational_state), target); } catch (error) { throw new ConflictError(error instanceof Error ? error.message : 'Invalid system transition.'); }
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_systems SET operational_state=$4,
      documentation_reference=COALESCE($5,documentation_reference),version=version+1,updated_by_staff_id=$6::uuid,updated_by_user_id=$7::uuid,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,target,documentationReference,actor.staffId,actor.appUserId]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_system' } as Outcome;
    await audit(client, scope, actor, `medical_gas.system.${action}`, 'medical_gas_system', result, actionId, current, { ...result, evidenceReference: documentationReference }, reason);
    return result;
  });
}

export async function createComponent(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['systemId','parentComponentId','assetId','componentType','engineeringIdentifier','locationId','locationLabel','documentationReference','notes']);
  const systemId = uuid(body.systemId, 'systemId', true)!;
  const parentComponentId = uuid(body.parentComponentId, 'parentComponentId');
  const assetId = uuid(body.assetId, 'assetId');
  const componentType = text(body.componentType, 'componentType', 40, true)!;
  if (!['source','storage','manifold','distribution','zone','valve_control','terminal','outlet','alarm_point','other'].includes(componentType)) throw new ValidationError('componentType is not supported.');
  const types = ['source','storage','manifold','distribution','zone','valve_control','terminal','outlet','alarm_point','other'];
  if (!types.includes(componentType)) throw new ValidationError('componentType is not supported.');
  const engineeringIdentifier = rule(() => checkOptionalCode(body.engineeringIdentifier, 'Equipment tag'));
  const locationId = uuid(body.locationId, 'locationId');
  const locationLabel = text(body.locationLabel, 'locationLabel', 200);
  const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  const notes = text(body.notes, 'notes', 4000);
  return mutate(scope, facilityId, key, 'medical_gas.component.create', { systemId, parentComponentId, assetId, componentType, engineeringIdentifier, locationId, locationLabel, documentationReference, notes }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_components
      (organization_id,facility_id,system_id,parent_component_id,asset_id,component_type,engineering_identifier,location_id,location_label,documentation_reference,notes,created_by_staff_id,created_by_user_id,updated_by_staff_id,updated_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8::uuid,$9,$10,$11,$12::uuid,$13::uuid,$12::uuid,$13::uuid) RETURNING *`,
    [scope.organizationId,facilityId,systemId,parentComponentId,assetId,componentType,engineeringIdentifier,locationId,locationLabel,documentationReference,notes,actor.staffId,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_component' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.component.create', 'medical_gas_component', result, actionId);
    return result;
  });
}

export async function transitionComponent(scope: Scope, facilityId: string, id: string, action: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','reason','documentationReference']);
  const expected = version(body.expectedVersion); const reason = text(body.reason, 'reason', 2000, true)!;
  const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  const targetByAction: Record<string,string> = { activate: 'active', 'take-out-of-service': 'out_of_service', 'start-maintenance': 'maintenance', isolate: 'isolated', decommission: 'decommissioned' };
  const target = targetByAction[action]; if (!target) throw new ValidationError('Component action is not supported.');
  if (target === 'active' && !documentationReference) throw new ValidationError('A commissioning or return-to-service evidence reference is required to record activation.');
  return mutate(scope, facilityId, key, `medical_gas.component.${action}`, { id, expected, reason, documentationReference }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_components WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas component was not found.');
    checkVersion(current.version, expected);
    if (target === 'active') {
      const system = await client.query<{ operational_state: string; verification_state: string }>(`SELECT s.operational_state,fs.verification_state
        FROM hms.medical_gas_systems s JOIN hms.medical_gas_facility_services fs ON fs.id=s.service_id
        WHERE s.id=$1::uuid AND s.organization_id=$2::uuid AND s.facility_id=$3::uuid FOR SHARE OF s,fs`, [current.system_id,scope.organizationId,facilityId]);
      if (system.rows[0]?.operational_state !== 'active' || system.rows[0]?.verification_state !== 'verified') throw new ConflictError('The facility service and parent system must be explicitly verified/active before recording an active component state.');
    }
    try { assertComponentTransition(String(current.operational_state), target); } catch (error) { throw new ConflictError(error instanceof Error ? error.message : 'Invalid component transition.'); }
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_components SET operational_state=$4,
      documentation_reference=COALESCE($5,documentation_reference),version=version+1,updated_by_staff_id=$6::uuid,updated_by_user_id=$7::uuid,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,target,documentationReference,actor.staffId,actor.appUserId]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_component' } as Outcome;
    await audit(client, scope, actor, `medical_gas.component.${action}`, 'medical_gas_component', result, actionId, current, { ...result, evidenceReference: documentationReference }, reason);
    return result;
  });
}

export async function createTemplate(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['serviceId','templateCode','templateName','revision','configuration']);
  const serviceId = uuid(body.serviceId, 'serviceId', true)!;
  const templateCode = rule(() => checkChecklistCode(body.templateCode));
  const templateName = rule(() => checkName(body.templateName, 'Checklist name'));
  const revision = rule(() => checkProcedureVersion(body.revision));
  const configuration = rule(() => checkChecklist(body.configuration));
  return mutate(scope, facilityId, key, 'medical_gas.template.create', { serviceId, templateCode, templateName, revision, configuration }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_inspection_templates
      (organization_id,facility_id,service_id,template_code,template_name,revision,configuration,created_by_staff_id,created_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::jsonb,$8::uuid,$9::uuid) RETURNING *`,
    [scope.organizationId,facilityId,serviceId,templateCode,templateName,revision,JSON.stringify(configuration),actor.staffId,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_inspection_template' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.template.create', 'medical_gas_inspection_template', result, actionId);
    return result;
  });
}

export async function createInspection(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['systemId','componentId','assetId','templateId','inspectionType','performedAt','observedValues','nextDueAt','documentationReference','notes']);
  const systemId = uuid(body.systemId, 'systemId', true)!; const componentId = uuid(body.componentId, 'componentId');
  const assetId = uuid(body.assetId, 'assetId'); const templateId = uuid(body.templateId, 'templateId');
  const inspectionType = rule(() => checkName(body.inspectionType, 'Inspection type', 160));
  const performedAt = date(body.performedAt, 'performedAt'); let observedValues = jsonObject(body.observedValues, 'observedValues');
  const nextDueAt = date(body.nextDueAt, 'nextDueAt'); const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  const notes = text(body.notes, 'notes', 4000);
  return mutate(scope, facilityId, key, 'medical_gas.inspection.create', { systemId, componentId, assetId, templateId, inspectionType, performedAt, observedValues, nextDueAt, documentationReference, notes }, async (client, actor, actionId) => {
    const system = await client.query<{ service_id: string }>('SELECT service_id FROM hms.medical_gas_systems WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid', [systemId,scope.organizationId,facilityId]);
    if (!system.rowCount) throw new NotFoundError('Medical Gas system was not found.');
    let templateRevision: string | null = null;
    if (templateId) {
      const template = await client.query<{ revision: string; service_id: string; configuration: unknown }>('SELECT revision,service_id,configuration FROM hms.medical_gas_inspection_templates WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid AND active=true', [templateId,scope.organizationId,facilityId]);
      if (!template.rowCount || template.rows[0].service_id !== system.rows[0].service_id) throw new ValidationError('templateId must be an active template for the selected system service.');
      templateRevision = template.rows[0].revision;
      observedValues = rule(() => checkObservedValues(observedValues, asChecklist(template.rows[0].configuration)));
    } else observedValues = rule(() => checkObservedValues(observedValues, null));
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_inspections
      (organization_id,facility_id,system_id,component_id,asset_id,template_id,inspection_type,template_revision,observed_values,performed_at,performed_by_staff_id,next_due_at,documentation_reference,notes,created_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9::jsonb,COALESCE($10::timestamptz,now()),$11::uuid,$12::timestamptz,$13,$14,$15::uuid) RETURNING *`,
    [scope.organizationId,facilityId,systemId,componentId,assetId,templateId,inspectionType,templateRevision,JSON.stringify(observedValues),performedAt,actor.staffId,nextDueAt,documentationReference,notes,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_inspection' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.inspection.create', 'medical_gas_inspection', result, actionId);
    return result;
  });
}

/** The checklist of the inspection's template (null when it has none). */
async function inspectionChecklist(client: PoolClient, templateId: unknown) {
  if (!templateId) return null;
  const found = await client.query<{ configuration: unknown }>('SELECT configuration FROM hms.medical_gas_inspection_templates WHERE id=$1::uuid', [templateId]);
  return asChecklist(found.rows[0]?.configuration);
}

export async function updateInspectionDraft(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','observedValues','outcome','performedAt','nextDueAt','documentationReference','notes']);
  const expected = version(body.expectedVersion);
  let observedValues = body.observedValues === undefined ? undefined : jsonObject(body.observedValues, 'observedValues');
  const outcome = body.outcome === undefined ? undefined : text(body.outcome, 'outcome', 40);
  if (outcome && !['passed','failed','requires_action','not_applicable','cancelled'].includes(outcome)) throw new ValidationError('outcome is not supported.');
  const performedAt = body.performedAt === undefined ? undefined : date(body.performedAt, 'performedAt');
  const nextDueAt = body.nextDueAt === undefined ? undefined : date(body.nextDueAt, 'nextDueAt');
  const documentationReference = body.documentationReference === undefined ? undefined : text(body.documentationReference, 'documentationReference', 1000);
  const notes = body.notes === undefined ? undefined : text(body.notes, 'notes', 4000);
  const changes = { observedValues, outcome, performedAt, nextDueAt, documentationReference, notes };
  if (Object.values(changes).every((value) => value === undefined)) throw new ValidationError('At least one draft field must be provided.');
  return mutate(scope, facilityId, key, 'medical_gas.inspection.update_draft', { id, expected, changes }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_inspections WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas inspection was not found.');
    if (current.status !== 'draft') throw new ConflictError('Finalized inspections are immutable; create an amendment.');
    checkVersion(current.version, expected);
    if (observedValues !== undefined) {
      const checked = observedValues;
      const checklist = await inspectionChecklist(client, current.template_id);
      observedValues = rule(() => checkObservedValues(checked, checklist));
    }
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_inspections SET
      observed_values=CASE WHEN $4::boolean THEN $5::jsonb ELSE observed_values END,
      outcome=CASE WHEN $6::boolean THEN $7::text ELSE outcome END,
      performed_at=CASE WHEN $8::boolean THEN $9::timestamptz ELSE performed_at END,
      next_due_at=CASE WHEN $10::boolean THEN $11::timestamptz ELSE next_due_at END,
      documentation_reference=CASE WHEN $12::boolean THEN $13::text ELSE documentation_reference END,
      notes=CASE WHEN $14::boolean THEN $15::text ELSE notes END,
      version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`,
    [id,scope.organizationId,facilityId,observedValues!==undefined,observedValues===undefined?null:JSON.stringify(observedValues),outcome!==undefined,outcome??null,performedAt!==undefined,performedAt??null,nextDueAt!==undefined,nextDueAt??null,documentationReference!==undefined,documentationReference??null,notes!==undefined,notes??null]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_inspection' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.inspection.update_draft', 'medical_gas_inspection', result, actionId, { version: current.version }, { version: result.version, changes });
    return result;
  });
}

export async function finalizeInspection(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','outcome','reason']);
  const expected = version(body.expectedVersion); const outcome = text(body.outcome, 'outcome', 40, true)!;
  if (!['passed','failed','requires_action','not_applicable','cancelled'].includes(outcome)) throw new ValidationError('outcome is not supported.');
  const reason = text(body.reason, 'reason', 2000);
  return mutate(scope, facilityId, key, 'medical_gas.inspection.finalize', { id, expected, outcome, reason }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_inspections WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas inspection was not found.');
    if (current.status !== 'draft') throw new ConflictError('Only draft inspections can be finalized.');
    checkVersion(current.version, expected);
    // A pass, fail or "needs action" result needs every required check answered.
    if (['passed', 'failed', 'requires_action'].includes(outcome)) {
      const checklist = await inspectionChecklist(client, current.template_id);
      rule(() => checkObservedValues(current.observed_values, checklist, { final: true }));
    }
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_inspections SET status='finalized',outcome=$4,reviewer_staff_id=$5::uuid,
      finalized_by_staff_id=$5::uuid,finalized_at=now(),version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,outcome,actor.staffId]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_inspection' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.inspection.finalize', 'medical_gas_inspection', result, actionId, { status: current.status, version: current.version }, { status: 'finalized', outcome, version: result.version }, reason ?? undefined);
    return result;
  });
}

export async function amendInspection(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['correctionReason','observedValues','outcome','performedAt','nextDueAt','documentationReference','notes']);
  const correctionReason = text(body.correctionReason, 'correctionReason', 2000, true)!;
  const changes: Row = {};
  for (const name of ['observedValues','outcome','performedAt','nextDueAt','documentationReference','notes']) if (body[name] !== undefined) changes[name] = body[name];
  if (changes.observedValues !== undefined) changes.observedValues = jsonObject(changes.observedValues, 'observedValues');
  if (changes.outcome !== undefined && changes.outcome !== null && !['passed','failed','requires_action','not_applicable','cancelled'].includes(String(changes.outcome))) throw new ValidationError('outcome is not supported.');
  if (changes.performedAt !== undefined) changes.performedAt = date(changes.performedAt, 'performedAt');
  if (changes.nextDueAt !== undefined) changes.nextDueAt = date(changes.nextDueAt, 'nextDueAt');
  if (changes.documentationReference !== undefined) changes.documentationReference = text(changes.documentationReference, 'documentationReference', 1000);
  if (changes.notes !== undefined) changes.notes = text(changes.notes, 'notes', 4000);
  const request = { id, correctionReason, changes };
  return mutate(scope, facilityId, key, 'medical_gas.inspection.amend', request, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_inspections WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas inspection was not found.');
    if (current.status !== 'finalized') throw new ConflictError('Only a finalized inspection can be amended.');
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_inspections
      (organization_id,facility_id,system_id,component_id,asset_id,template_id,inspection_type,template_revision,observed_values,outcome,performed_at,performed_by_staff_id,next_due_at,documentation_reference,notes,supersedes_inspection_id,correction_reason,created_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9::jsonb,$10,$11::timestamptz,$12::uuid,$13::timestamptz,$14,$15,$16::uuid,$17,$18::uuid) RETURNING *`,
    [scope.organizationId,facilityId,current.system_id,current.component_id,current.asset_id,current.template_id,current.inspection_type,current.template_revision,
      JSON.stringify(changes.observedValues ?? current.observed_values),changes.outcome ?? current.outcome,changes.performedAt ?? current.performed_at,actor.staffId,
      changes.nextDueAt ?? current.next_due_at,changes.documentationReference ?? current.documentation_reference,changes.notes ?? current.notes,id,correctionReason,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_inspection' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.inspection.amend', 'medical_gas_inspection', result, actionId, { supersedesInspectionId: id }, { ...result, correctionReason });
    return result;
  });
}

export async function createFault(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['systemId','componentId','assetId','faultType','locationId','locationLabel','observedAt','description','escalatedTo','documentationReference']);
  const systemId = uuid(body.systemId, 'systemId', true)!; const componentId = uuid(body.componentId, 'componentId'); const assetId = uuid(body.assetId, 'assetId');
  const faultType = rule(() => checkName(body.faultType, 'Fault or alarm', 100)); const locationId = uuid(body.locationId, 'locationId');
  const locationLabel = text(body.locationLabel, 'locationLabel', 200); const observedAt = date(body.observedAt, 'observedAt');
  const description = rule(() => checkDescription(body.description, 'Description')); const escalatedTo = text(body.escalatedTo, 'escalatedTo', 300);
  const documentationReference = text(body.documentationReference, 'documentationReference', 1000);
  return mutate(scope, facilityId, key, 'medical_gas.fault.report', { systemId, componentId, assetId, faultType, locationId, locationLabel, observedAt, description, escalatedTo, documentationReference }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_faults
      (organization_id,facility_id,system_id,component_id,asset_id,fault_type,location_id,location_label,observed_at,description,reported_by_staff_id,reported_by_user_id,escalated_to,documentation_reference)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7::uuid,$8,COALESCE($9::timestamptz,now()),$10,$11::uuid,$12::uuid,$13,$14) RETURNING *`,
    [scope.organizationId,facilityId,systemId,componentId,assetId,faultType,locationId,locationLabel,observedAt,description,actor.staffId,actor.appUserId,escalatedTo,documentationReference]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_fault' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.fault.report', 'medical_gas_fault', result, actionId);
    return result;
  });
}

export async function transitionFault(scope: Scope, facilityId: string, id: string, action: string, key: string, raw: unknown) {
  const body = obj(raw);
  const allowed = action === 'acknowledge' ? ['expectedVersion','reason'] : action === 'resolve' ? ['expectedVersion','resolution','documentationReference'] : action === 'close' ? ['expectedVersion','reason'] : [];
  if (!allowed.length) throw new ValidationError('Fault action is not supported.'); keys(body, allowed);
  const expected = version(body.expectedVersion);
  const reason = body.reason === undefined ? null : text(body.reason, 'reason', 2000, action === 'close');
  const resolution = body.resolution === undefined ? null : text(body.resolution, 'resolution', 4000, action === 'resolve');
  const documentationReference = body.documentationReference === undefined ? null : text(body.documentationReference, 'documentationReference', 1000);
  const target = action === 'acknowledge' ? 'acknowledged' : action === 'resolve' ? 'resolved' : 'closed';
  return mutate(scope, facilityId, key, `medical_gas.fault.${action}`, { id, expected, reason, resolution, documentationReference }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_faults WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas fault was not found.');
    checkVersion(current.version, expected);
    try { assertFaultTransition(String(current.status), target); } catch (error) { throw new ConflictError(error instanceof Error ? error.message : 'Invalid fault transition.'); }
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_faults SET status=$4,
      acknowledged_by_staff_id=CASE WHEN $4='acknowledged' THEN $5::uuid ELSE acknowledged_by_staff_id END,
      acknowledged_at=CASE WHEN $4='acknowledged' THEN now() ELSE acknowledged_at END,
      resolution=CASE WHEN $4='resolved' THEN $6::text ELSE resolution END,
      resolved_by_staff_id=CASE WHEN $4='resolved' THEN $5::uuid ELSE resolved_by_staff_id END,
      resolved_at=CASE WHEN $4='resolved' THEN now() ELSE resolved_at END,
      closed_by_staff_id=CASE WHEN $4='closed' THEN $5::uuid ELSE closed_by_staff_id END,
      closed_at=CASE WHEN $4='closed' THEN now() ELSE closed_at END,
      documentation_reference=COALESCE($7,documentation_reference),version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`,
    [id,scope.organizationId,facilityId,target,actor.staffId,resolution,documentationReference]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_fault' } as Outcome;
    await audit(client, scope, actor, `medical_gas.fault.${action}`, 'medical_gas_fault', result, actionId, { status: current.status, version: current.version }, { ...result, reason, documentationReference }, reason ?? undefined);
    return result;
  });
}

export async function createMaintenanceRequirement(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['systemId','componentId','faultId','assetId','maintenanceType','details','scheduledAt','notes']);
  const systemId = uuid(body.systemId, 'systemId', true)!; const componentId = uuid(body.componentId, 'componentId'); const faultId = uuid(body.faultId, 'faultId');
  const assetId = uuid(body.assetId, 'assetId', true)!; const maintenanceType = text(body.maintenanceType, 'maintenanceType', 200, true)!;
  const details = text(body.details, 'details', 4000, true)!; const scheduledAt = date(body.scheduledAt, 'scheduledAt'); const notes = text(body.notes, 'notes', 2000);
  return mutate(scope, facilityId, key, 'medical_gas.maintenance.report', { systemId, componentId, faultId, assetId, maintenanceType, details, scheduledAt, notes }, async (client, actor, actionId) => {
    const system = await client.query<{ asset_id: string | null }>('SELECT asset_id FROM hms.medical_gas_systems WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid', [systemId,scope.organizationId,facilityId]);
    if (!system.rowCount) throw new NotFoundError('Medical Gas system was not found.');
    if (system.rows[0].asset_id && system.rows[0].asset_id !== assetId) throw new ValidationError('assetId must match the linked system asset.');
    if (componentId) {
      const component = await client.query<{ asset_id: string | null }>('SELECT asset_id FROM hms.medical_gas_components WHERE id=$1::uuid AND system_id=$2::uuid AND organization_id=$3::uuid AND facility_id=$4::uuid', [componentId,systemId,scope.organizationId,facilityId]);
      if (!component.rowCount) throw new ValidationError('componentId must belong to systemId in this facility.');
      if (component.rows[0].asset_id && component.rows[0].asset_id !== assetId) throw new ValidationError('assetId must match the linked component asset.');
    }
    if (faultId) {
      const fault = await client.query<{ asset_id: string | null }>('SELECT asset_id FROM hms.medical_gas_faults WHERE id=$1::uuid AND system_id=$2::uuid AND organization_id=$3::uuid AND facility_id=$4::uuid', [faultId,systemId,scope.organizationId,facilityId]);
      if (!fault.rowCount) throw new ValidationError('faultId must belong to systemId in this facility.');
      if (fault.rows[0].asset_id && fault.rows[0].asset_id !== assetId) throw new ValidationError('assetId must match the linked fault asset.');
    }
    const inserted = await client.query<Row>(`INSERT INTO hms.medical_gas_maintenance_links
      (organization_id,facility_id,system_id,component_id,fault_id,asset_id,maintenance_type,details,scheduled_at,linked_by_staff_id,linked_by_user_id,notes)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9::timestamptz,$10::uuid,$11::uuid,$12) RETURNING *`,
    [scope.organizationId,facilityId,systemId,componentId,faultId,assetId,maintenanceType,details,scheduledAt,actor.staffId,actor.appUserId,notes]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'medical_gas_maintenance_requirement' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.maintenance.report', 'medical_gas_maintenance_requirement', result, actionId);
    return result;
  });
}

export async function authorizeMaintenanceRequirement(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','authorizationReason']); const expected = version(body.expectedVersion);
  const authorizationReason = text(body.authorizationReason, 'authorizationReason', 2000, true)!;
  return mutate(scope, facilityId, key, 'medical_gas.maintenance.authorize', { id, expected, authorizationReason }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_maintenance_links WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas maintenance requirement was not found.');
    checkVersion(current.version, expected);
    if (current.requirement_state !== 'reported') throw new ConflictError('Only a reported maintenance requirement can be authorized.');
    const work = await client.query<Row>(`INSERT INTO hms.asset_maintenance(asset_id,maintenance_type,status,scheduled_at,findings)
      VALUES($1::uuid,$2,'scheduled',$3::timestamptz,$4) RETURNING *`, [current.asset_id,`Medical Gas: ${current.maintenance_type}`,current.scheduled_at,current.details]);
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_maintenance_links SET requirement_state='authorized',authorization_reason=$4,
      authorized_by_staff_id=$5::uuid,authorized_by_user_id=$6::uuid,authorized_at=now(),asset_maintenance_id=$7::uuid,version=version+1
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,authorizationReason,actor.staffId,actor.appUserId,work.rows[0].id]);
    if (current.fault_id) await client.query(`UPDATE hms.medical_gas_faults SET status=CASE WHEN status='acknowledged' THEN 'work_open' ELSE status END,
      asset_id=COALESCE(asset_id,$5::uuid),maintenance_id=$4::uuid,version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid`, [current.fault_id,scope.organizationId,facilityId,work.rows[0].id,current.asset_id]);
    const result = { id: String(updated.rows[0].id), ...(row(updated.rows[0]) as Row), workStatus: work.rows[0].status, workType: work.rows[0].maintenance_type, resourceType: 'medical_gas_maintenance_requirement' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.maintenance.authorize', 'medical_gas_maintenance_requirement', result, actionId, { requirementState: current.requirement_state, version: current.version }, { ...result, workRecordId: work.rows[0].id }, authorizationReason);
    return result;
  });
}

export async function cancelMaintenanceRequirement(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','reason']); const expected = version(body.expectedVersion); const reason = text(body.reason, 'reason', 2000, true)!;
  return mutate(scope, facilityId, key, 'medical_gas.maintenance.cancel', { id, expected, reason }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.medical_gas_maintenance_links WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Medical Gas maintenance requirement was not found.');
    checkVersion(current.version, expected);
    if (current.requirement_state !== 'reported') throw new ConflictError('Only an un-authorized maintenance requirement can be cancelled here.');
    const updated = await client.query<Row>(`UPDATE hms.medical_gas_maintenance_links SET requirement_state='cancelled',authorization_reason=$4,version=version+1
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid RETURNING *`, [id,scope.organizationId,facilityId,reason]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'medical_gas_maintenance_requirement' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.maintenance.cancel', 'medical_gas_maintenance_requirement', result, actionId, { version: current.version }, result, reason);
    return result;
  });
}

export async function createCylinder(scope: Scope, facilityId: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['gasTypeId','cylinderNumber','serialNumber','capacity','capacityUnit','assetId','metadata']);
  const gasTypeId = uuid(body.gasTypeId, 'gasTypeId', true)!; const cylinderNumber = rule(() => checkCode(body.cylinderNumber, 'Cylinder number'));
  const serialNumber = text(body.serialNumber, 'serialNumber', 120); const capacity = body.capacity === undefined || body.capacity === null ? null : Number(body.capacity);
  if (capacity !== null && (!Number.isFinite(capacity) || capacity <= 0)) throw new ValidationError('capacity must be a positive number when provided.');
  const capacityUnit = text(body.capacityUnit, 'capacityUnit', 40); const assetId = uuid(body.assetId, 'assetId'); const metadata = jsonObject(body.metadata, 'metadata');
  return mutate(scope, facilityId, key, 'medical_gas.cylinder.create', { gasTypeId, cylinderNumber, serialNumber, capacity, capacityUnit, assetId, metadata }, async (client, actor, actionId) => {
    const inserted = await client.query<Row>(`INSERT INTO hms.gas_cylinders
      (organization_id,facility_id,gas_type_id,cylinder_number,serial_number,capacity,capacity_unit,status,asset_id,current_location_id,metadata,created_by_staff_id,created_by_user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::numeric,$7,'unverified',$8::uuid,NULL,$9::jsonb,$10::uuid,$11::uuid) RETURNING *`,
    [scope.organizationId,facilityId,gasTypeId,cylinderNumber,serialNumber,capacity,capacityUnit,assetId,JSON.stringify(metadata),actor.staffId,actor.appUserId]);
    const result = { ...(row(inserted.rows[0]) as Row), resourceType: 'gas_cylinder' } as Outcome;
    await audit(client, scope, actor, 'medical_gas.cylinder.create', 'gas_cylinder', result, actionId);
    return result;
  });
}

export async function moveCylinder(scope: Scope, facilityId: string, id: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','toLocationId','movementType','reason']); const expected = version(body.expectedVersion);
  const toLocationId = uuid(body.toLocationId, 'toLocationId', true)!;
  const movementType = text(body.movementType, 'movementType', 40, true)!;
  if (!['relocation','issue','return','service','initial_placement'].includes(movementType)) throw new ValidationError('movementType is not supported.');
  const reason = text(body.reason, 'reason', 2000, true)!;
  return mutate(scope, facilityId, key, 'medical_gas.cylinder.move', { id, expected, toLocationId, movementType, reason }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.gas_cylinders WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Gas cylinder was not found.');
    checkVersion(current.version, expected);
    if (current.status === 'retired') throw new ConflictError('A retired cylinder cannot be moved.');
    const destination = await client.query('SELECT 1 FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid', [toLocationId,facilityId]);
    if (!destination.rowCount) throw new ValidationError('toLocationId must identify a location in this facility.');
    const movement = await client.query<Row>(`INSERT INTO hms.gas_cylinder_movements
      (organization_id,facility_id,cylinder_id,from_location_id,to_location_id,movement_type,moved_by_staff_id,actor_user_id,moved_at,notes,request_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7::uuid,$8::uuid,now(),$9,$10::uuid) RETURNING *`,
    [scope.organizationId,facilityId,id,current.current_location_id,toLocationId,movementType,actor.staffId,actor.appUserId,reason,actionId]);
    const updated = await client.query<Row>(`UPDATE hms.gas_cylinders SET current_location_id=$4::uuid,version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid AND version=$5 RETURNING *`, [id,scope.organizationId,facilityId,toLocationId,expected]);
    if (!updated.rowCount) throw new ConflictError('The cylinder changed since it was loaded. Refresh and retry.');
    const result = { id, resourceType: 'gas_cylinder_movement', movement: row(movement.rows[0]), cylinder: row(updated.rows[0]), version: updated.rows[0].version } as Outcome;
    await audit(client, scope, actor, 'medical_gas.cylinder.move', 'gas_cylinder', { id, resourceType: 'gas_cylinder' }, actionId, { currentLocationId: current.current_location_id, version: current.version }, { currentLocationId: toLocationId, version: updated.rows[0].version, movementId: movement.rows[0].id, movementType }, reason);
    return result;
  });
}

export async function transitionCylinder(scope: Scope, facilityId: string, id: string, action: string, key: string, raw: unknown) {
  const body = obj(raw); keys(body, ['expectedVersion','reason','evidenceReference']); const expected = version(body.expectedVersion);
  const reason = text(body.reason, 'reason', 2000, true)!; const evidenceReference = text(body.evidenceReference, 'evidenceReference', 1000);
  const targetByAction: Record<string,string> = { quarantine: 'quarantined', release: 'available', 'take-out-of-service': 'out_of_service', retire: 'retired', issue: 'issued', 'mark-in-use': 'in_use', return: 'available' };
  const target = targetByAction[action]; if (!target) throw new ValidationError('Cylinder action is not supported.');
  if (action === 'release' && !evidenceReference) throw new ValidationError('An approved release evidence reference is required.');
  return mutate(scope, facilityId, key, `medical_gas.cylinder.${action}`, { id, expected, reason, evidenceReference }, async (client, actor, actionId) => {
    const selected = await client.query<Row>('SELECT * FROM hms.gas_cylinders WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid FOR UPDATE', [id,scope.organizationId,facilityId]);
    const current = selected.rows[0]; if (!current) throw new NotFoundError('Gas cylinder was not found.');
    checkVersion(current.version, expected);
    try { assertCylinderTransition(String(current.status), target); } catch (error) { throw new ConflictError(error instanceof Error ? error.message : 'Invalid cylinder transition.'); }
    if (target === 'available' && action !== 'return' && !evidenceReference) throw new ValidationError('An evidence reference is required to record availability.');
    const updated = await client.query<Row>(`UPDATE hms.gas_cylinders SET status=$4,version=version+1,updated_at=now()
      WHERE id=$1::uuid AND organization_id=$2::uuid AND facility_id=$3::uuid AND version=$5 RETURNING *`, [id,scope.organizationId,facilityId,target,expected]);
    const result = { ...(row(updated.rows[0]) as Row), resourceType: 'gas_cylinder' } as Outcome;
    await audit(client, scope, actor, `medical_gas.cylinder.${action}`, 'gas_cylinder', result, actionId, { status: current.status, version: current.version }, { ...result, evidenceReference }, reason);
    return result;
  });
}

export async function listGasTypes(scope: Scope) {
  const result = await query<Row>('SELECT id,organization_id,code,name,unit,active FROM hms.gas_types WHERE organization_id=$1::uuid AND active=true ORDER BY name,code', [scope.organizationId]);
  return result.rows.map((item) => row(item));
}

export async function getServiceForFacility(scope: Scope, id: string) {
  const found = await query<Row>('SELECT * FROM hms.medical_gas_facility_services WHERE id=$1::uuid AND organization_id=$2::uuid', [id,scope.organizationId]);
  if (!found.rowCount) throw new NotFoundError('Medical Gas service was not found.');
  return row(found.rows[0]);
}
