import type { PoolClient, QueryResultRow } from 'pg';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  assertIcuStayTransition,
  canTransitionIcuStay,
  hashIcuRequest,
  matchesIcuTransferDestination,
  type IcuStayStatus,
} from './icu-workflow.rules';
import {
  createAssessmentSchema,
  createClinicalEventSchema,
  createDischargeSummarySchema,
  createFluidSchema,
  createHandoverSchema,
  createMonitoringSchema,
  createRoundSchema,
  createVentilatorEventSchema,
  createVentilatorSchema,
  createVentilatorSettingSchema,
  createUnitSchema,
  createBedSchema,
  createStaySchema,
  idempotencyKeySchema,
  stayActionSchema,
  updateUnitSchema,
  updateAssessmentDraftSchema,
  type CreateBedInput,
  type CreateStayInput,
  type CreateUnitInput,
  type StayActionInput,
} from './icu-workflow.validation';
import { createIcuAdmissionSchema } from '@/modules/icu-admissions/icu-admission.validation';
import { mapIcuAdmissionRowToDomain } from '@/modules/icu-admissions/icu-admission.mapper';
import type { SearchIcuAdmissionsDto, UpdateIcuAdmissionDto } from '@/modules/icu-admissions/icu-admission.types';
import { mapIcuBedRowToDomain, mapIcuBedSearchRowToDomain } from '@/modules/icu-beds/icu-bed.mapper';
import type { SearchIcuBedsDto } from '@/modules/icu-beds/icu-bed.types';
import { mapIcuMonitoringRowToDomain } from '@/modules/icu-monitoring/icu-monitoring.mapper';
import type { IcuMonitoringMetadata, SearchIcuMonitoringDto, UpdateIcuMonitoringDto } from '@/modules/icu-monitoring/icu-monitoring.types';
import { mapIcuCareRowToDomain } from '@/modules/icu-care/icu-care.mapper';
import type { SearchIcuCareDto, UpdateIcuCareDto } from '@/modules/icu-care/icu-care.types';
import { createIcuCareSchema } from '@/modules/icu-care/icu-care.validation';

export interface IcuScope {
  organizationId: string;
  authUserId: string;
}

interface Actor {
  userId: string;
  staffId: string;
}

interface StayRow extends QueryResultRow {
  id: string;
  facility_id: string;
  patient_id: string;
  encounter_id: string;
  admission_id: string | null;
  icu_unit_id: string;
  icu_bed_id: string | null;
  status: IcuStayStatus;
  version: number;
}

interface MutationResult {
  id: string;
  resourceType: string;
  patientId?: string;
  encounterId?: string;
  status?: string;
  version?: number;
  admissionId?: string;
}

type Prepared = Record<string, unknown>;
type Prepare = (client: PoolClient, actor: Actor) => Promise<Prepared>;
type Change = (client: PoolClient, actor: Actor, prepared: Prepared) => Promise<MutationResult>;

async function resolveActor(client: PoolClient, scope: IcuScope): Promise<Actor> {
  const result = await client.query<{ user_id: string; staff_id: string }>(`
    SELECT u.id AS user_id, s.id AS staff_id
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2::uuid
    WHERE u.auth_user_id = $1::uuid
      AND u.status = 'active'
      AND s.employment_status = 'active'
      AND (s.termination_date IS NULL OR s.termination_date > current_date)
    ORDER BY s.updated_at DESC, s.id
    LIMIT 2
  `, [scope.authUserId, scope.organizationId]);
  if (result.rows.length !== 1) throw new NotFoundError('An active staff identity for the authenticated user was not found in this organization.');
  return { userId: result.rows[0].user_id, staffId: result.rows[0].staff_id };
}

async function beginAction(
  client: PoolClient,
  scope: IcuScope,
  actor: Actor,
  operation: string,
  key: string,
  request: unknown,
): Promise<{ replay: MutationResult | null; id: string; hash: string }> {
  const parsedKey = idempotencyKeySchema.safeParse(key);
  if (!parsedKey.success) throw new ValidationError('A valid Idempotency-Key header is required.');
  const hash = hashIcuRequest(request);
  const lockName = `${scope.organizationId}:${actor.userId}:${operation}:${key}`;
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockName]);
  const existing = await client.query<{ id: string; request_hash: string; status: string; outcome: MutationResult }>(`
    SELECT id, request_hash, status, outcome
    FROM hms.icu_action_requests
    WHERE organization_id = $1::uuid AND actor_user_id = $2::uuid
      AND operation = $3 AND idempotency_key = $4
    FOR UPDATE
  `, [scope.organizationId, actor.userId, operation, key]);
  if (existing.rows[0]) {
    const action = existing.rows[0];
    if (action.request_hash.trim() !== hash) throw new ConflictError('This Idempotency-Key was already used for a different ICU request.');
    if (action.status !== 'completed') throw new ConflictError('The matching ICU request is still pending. Retry with the same key.');
    return { replay: action.outcome, id: action.id, hash };
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.icu_action_requests
      (organization_id, actor_user_id, operation, idempotency_key, request_hash, status, outcome)
    VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'pending', '{}'::jsonb)
    RETURNING id
  `, [scope.organizationId, actor.userId, operation, key, hash]);
  return { replay: null, id: inserted.rows[0].id, hash };
}

async function completeAction(client: PoolClient, actionId: string, result: MutationResult): Promise<void> {
  // The outcome is deliberately limited to identifiers and workflow state.
  await client.query(`
    UPDATE hms.icu_action_requests
    SET status = 'completed', outcome = $2::jsonb,
        resource_type = $3, resource_id = $4::uuid, completed_at = now()
    WHERE id = $1::uuid AND status = 'pending'
  `, [actionId, JSON.stringify(result), result.resourceType, result.id]);
}

async function mutate(
  scope: IcuScope,
  key: string | undefined,
  operation: string,
  request: unknown,
  entityType: string,
  prepare: Prepare,
  change: Change,
  auditAction = operation,
  allowMissingIdempotency = false,
  auditValues: Record<string, unknown> = {},
): Promise<MutationResult> {
  return transaction(async (client) => {
    const actor = await resolveActor(client, scope);
    let action: { replay: MutationResult | null; id: string; hash: string } | null = null;
    if (key?.trim() || !allowMissingIdempotency) {
      action = await beginAction(client, scope, actor, operation, key ?? '', request);
      if (action.replay) return action.replay;
    }
    // A completed idempotent request replays before resource state is revalidated.
    const prepared = await prepare(client, actor);
    const result = await change(client, actor, prepared);
    await writeAuditEvent(client, {
      organizationId: scope.organizationId,
      authUserId: scope.authUserId,
      action: auditAction,
      entityType: result.resourceType || entityType,
      entityId: result.id,
      patientId: result.patientId,
      encounterId: result.encounterId,
      requestId: action?.id,
      newValues: { ...auditValues, resourceType: result.resourceType, status: result.status, version: result.version },
    });
    if (action) await completeAction(client, action.id, result);
    return result;
  });
}

async function getStay(
  client: PoolClient,
  scope: IcuScope,
  stayId: string,
  lock = false,
): Promise<StayRow> {
  const result = await client.query<StayRow>(`
    SELECT s.*
    FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id = s.facility_id
    WHERE s.id = $1::uuid AND f.organization_id = $2::uuid
    ${lock ? 'FOR UPDATE OF s' : ''}
  `, [stayId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU stay was not found in this organization.');
  return result.rows[0];
}

async function getStayInTransaction(client: PoolClient, scope: IcuScope, stayId: string, lock = false) {
  return getStay(client, scope, stayId, lock);
}

export async function getIcuStayFacilityId(scope: IcuScope, stayId: string): Promise<string> {
  const result = await query<{ facility_id: string }>(`
    SELECT s.facility_id
    FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id = s.facility_id
    WHERE s.id = $1::uuid AND f.organization_id = $2::uuid
  `, [stayId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU stay was not found in this organization.');
  return result.rows[0].facility_id;
}

export async function getVentilatorAssignmentFacilityId(scope: IcuScope, assignmentId: string): Promise<string> {
  const result = await query<{ facility_id: string }>(`
    SELECT s.facility_id
    FROM hms.ventilator_assignments va
    JOIN hms.icu_stays s ON s.id=va.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE va.id=$1::uuid AND f.organization_id=$2::uuid
  `, [assignmentId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Ventilator assignment was not found in this organization.');
  return result.rows[0].facility_id;
}

function outcome(row: { id: string; status?: string; version?: number }, resourceType: string, patientId?: string, encounterId?: string): MutationResult {
  return {
    id: row.id,
    resourceType,
    ...(patientId ? { patientId } : {}),
    ...(encounterId ? { encounterId } : {}),
    ...(row.status ? { status: row.status } : {}),
    ...(row.version !== undefined ? { version: row.version } : {}),
  };
}

async function ensureFacility(client: PoolClient, facilityId: string, organizationId: string): Promise<void> {
  const found = await client.query('SELECT 1 FROM hms.facilities WHERE id = $1::uuid AND organization_id = $2::uuid', [facilityId, organizationId]);
  if (!found.rowCount) throw new NotFoundError('Facility was not found in this organization.');
}

export async function searchIcuUnits(scope: IcuScope, facilityId?: string) {
  const result = await query(`
    SELECT u.* FROM hms.icu_units u
    JOIN hms.facilities f ON f.id = u.facility_id
    WHERE f.organization_id = $1::uuid AND ($2::uuid IS NULL OR u.facility_id = $2::uuid)
    ORDER BY u.name, u.id
  `, [scope.organizationId, facilityId ?? null]);
  return result.rows;
}

export async function getIcuUnit(scope: IcuScope, unitId: string) {
  const result = await query(`
    SELECT u.* FROM hms.icu_units u JOIN hms.facilities f ON f.id=u.facility_id
    WHERE u.id=$1::uuid AND f.organization_id=$2::uuid
  `, [unitId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU unit was not found in this organization.');
  return result.rows[0];
}

export async function createIcuUnit(scope: IcuScope, input: unknown, key: string) {
  const parsed = createUnitSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU unit data.', parsed.error.flatten());
  const data = parsed.data;
  return mutate(scope, key, 'icu.unit.create', data, 'icu_unit', async (client) => {
    await ensureFacility(client, data.facilityId, scope.organizationId);
    return {};
  }, async (client) => {
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.icu_units
        (facility_id, department_id, location_id, code, name, icu_type, description, capacity, is_active)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)
      RETURNING id
    `, [data.facilityId, data.departmentId ?? null, data.locationId ?? null, data.code, data.name, data.icuType ?? null, data.description ?? null, data.capacity, data.isActive]);
    return outcome(inserted.rows[0], 'icu_unit');
  });
}

export async function updateIcuUnit(scope: IcuScope, unitId: string, input: unknown, key: string) {
  const parsed = updateUnitSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU unit update.', parsed.error.flatten());
  const data = parsed.data;
  const keys = Object.keys(data) as Array<keyof typeof data>;
  return mutate(scope, key, 'icu.unit.update', { unitId, data }, 'icu_unit', async (client) => {
    const found = await client.query<{ facility_id: string }>(`
      SELECT u.facility_id FROM hms.icu_units u JOIN hms.facilities f ON f.id=u.facility_id
      WHERE u.id=$1::uuid AND f.organization_id=$2::uuid FOR UPDATE OF u
    `, [unitId, scope.organizationId]);
    if (!found.rows[0]) throw new NotFoundError('ICU unit was not found in this organization.');
    return {};
  }, async (client) => {
    const columnMap: Record<string, string> = { departmentId: 'department_id', locationId: 'location_id', code: 'code', name: 'name', icuType: 'icu_type', description: 'description', capacity: 'capacity', isActive: 'is_active' };
    const values: unknown[] = [];
    const sets = keys.map((keyName) => {
      values.push(data[keyName]);
      return `${columnMap[keyName]}=$${values.length}`;
    });
    values.push(unitId, scope.organizationId);
    const updated = await client.query<{ id: string }>(`
      UPDATE hms.icu_units u SET ${sets.join(', ')}, updated_at=now()
      FROM hms.facilities f WHERE u.facility_id=f.id AND u.id=$${values.length - 1}::uuid
        AND f.organization_id=$${values.length}::uuid RETURNING u.id
    `, values);
    if (!updated.rows[0]) throw new NotFoundError('ICU unit was not found in this organization.');
    return outcome(updated.rows[0], 'icu_unit');
  });
}

export async function searchIcuBeds(scope: IcuScope, facilityId?: string, unitId?: string) {
  const result = await query(`
    SELECT ib.*, b.ward_id, b.room_id, b.location_id, b.operational_status, b.active AS physical_active,
      f.organization_id
    FROM hms.icu_beds ib
    JOIN hms.icu_units u ON u.id=ib.icu_unit_id
    JOIN hms.facilities f ON f.id=u.facility_id
    JOIN hms.beds b ON b.id=ib.bed_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR u.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR ib.icu_unit_id=$3::uuid)
    ORDER BY u.name, ib.bed_number, ib.id
  `, [scope.organizationId, facilityId ?? null, unitId ?? null]);
  return result.rows;
}

export async function resolveIcuUnitForWard(scope: IcuScope, wardId: string, requestedUnitId?: string) {
  const result = await query<{ id: string }>(`
    SELECT u.id FROM hms.wards w JOIN hms.facilities f ON f.id=w.facility_id
    JOIN hms.icu_units u ON u.facility_id=w.facility_id
    WHERE w.id=$1::uuid AND f.organization_id=$2::uuid AND lower(coalesce(w.ward_type,''))='icu'
      AND u.is_active AND ($3::uuid IS NULL OR u.id=$3::uuid)
      AND (u.location_id IS NULL OR w.location_id IS NULL OR u.location_id=w.location_id)
    ORDER BY u.id LIMIT 2
  `, [wardId, scope.organizationId, requestedUnitId ?? null]);
  if (!result.rows[0]) throw new NotFoundError('No active ICU unit matched this ICU ward.');
  if (!requestedUnitId && result.rows.length > 1) throw new ValidationError('Provide icuUnitId when the ICU ward matches multiple units.');
  return result.rows[0].id;
}

export async function searchIcuBedsLegacy(scope: IcuScope, filters: Record<string, string | undefined>) {
  const result = await query(`
    SELECT ib.id,ib.icu_unit_id,ib.bed_id,ib.bed_number,ib.bed_type,ib.monitoring_level,
      ib.status,ib.is_active,ib.has_cardiac_monitor,ib.has_ventilator,ib.has_oxygen,ib.has_suction,
      b.ward_id,b.room_id,b.location_id,b.operational_status,b.active AS physical_active,
      b.metadata AS physical_metadata
    FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
    JOIN hms.facilities f ON f.id=u.facility_id JOIN hms.beds b ON b.id=ib.bed_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR u.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR b.ward_id=$3::uuid) AND ($4::uuid IS NULL OR b.room_id=$4::uuid)
      AND ($5::uuid IS NULL OR b.location_id=$5::uuid) AND ($6::text IS NULL OR ib.bed_number ILIKE '%'||$6||'%')
      AND ($7::text IS NULL OR ib.bed_type=$7) AND ($8::text IS NULL OR b.operational_status=$8)
      AND ($9::boolean IS NULL OR ib.is_active=$9)
    ORDER BY ib.bed_number,ib.id LIMIT $10 OFFSET $11
  `, [scope.organizationId, filters.facilityId ?? null, filters.wardId ?? null, filters.roomId ?? null, filters.locationId ?? null,
    filters.bedNumber ?? null, filters.bedType ?? null, filters.operationalStatus ?? null,
    filters.active == null ? null : filters.active === 'true', Number(filters.limit ?? 50), Number(filters.offset ?? 0)]);
  return result.rows.map(mapIcuBedSearchRowToDomain);
}

export async function getIcuBed(scope: IcuScope, id: string) {
  const result = await query(`
    SELECT ib.*,b.ward_id,b.room_id,b.location_id,b.operational_status,b.metadata AS physical_metadata
    FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
    JOIN hms.facilities f ON f.id=u.facility_id JOIN hms.beds b ON b.id=ib.bed_id
    WHERE (ib.id=$1::uuid OR ib.bed_id=$1::uuid) AND f.organization_id=$2::uuid
    ORDER BY (ib.id=$1::uuid) DESC LIMIT 1
  `, [id, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU bed was not found in this organization.');
  return mapLegacyIcuBedRow(result.rows[0]);
}

function mapLegacyIcuBedRow(row: Record<string, unknown>) {
  return mapIcuBedRowToDomain({
    id: row.id as string,
    ward_id: row.ward_id as string,
    room_id: row.room_id as string | null,
    location_id: row.location_id as string | null,
    bed_number: row.bed_number as string,
    bed_type: row.bed_type as string | null,
    operational_status: row.operational_status as string,
    active: row.is_active as boolean,
    metadata: (row.physical_metadata ?? {}) as Record<string, unknown>,
  });
}

export async function updateIcuBed(scope: IcuScope, id: string, input: unknown, key: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Invalid ICU bed update.');
  const data = input as Record<string, unknown>;
  const fieldMap: Record<string, string> = {
    bedNumber: 'bed_number', bedType: 'bed_type', monitoringLevel: 'monitoring_level',
    hasCardiacMonitor: 'has_cardiac_monitor', hasVentilator: 'has_ventilator', hasOxygen: 'has_oxygen',
    hasSuction: 'has_suction', notes: 'notes', isActive: 'is_active',
    wardId: 'ward_id', roomId: 'room_id', locationId: 'location_id', operationalStatus: 'operational_status', metadata: 'metadata',
  };
  const keys = Object.keys(data);
  if (!keys.length || keys.some((field) => !(field in fieldMap))) throw new ValidationError('Only ICU overlay fields may be changed; bed placement and operational history are managed separately.');
  const result = await mutate(scope, key || undefined, 'icu.bed.update', { id, data }, 'icu_bed', async (client) => {
    const found = await client.query<{ id: string; bed_id: string; facility_id: string }>(`
      SELECT ib.id,ib.bed_id,u.facility_id FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      JOIN hms.facilities f ON f.id=u.facility_id WHERE (ib.id=$1::uuid OR ib.bed_id=$1::uuid)
        AND f.organization_id=$2::uuid ORDER BY (ib.id=$1::uuid) DESC LIMIT 1 FOR UPDATE OF ib
    `, [id, scope.organizationId]);
    if (!found.rows[0]) throw new NotFoundError('ICU bed was not found in this organization.');
    await client.query('SELECT id FROM hms.beds WHERE id=$1::uuid FOR UPDATE', [found.rows[0].bed_id]);
    if (data.wardId !== undefined) {
      const ward = await client.query('SELECT id FROM hms.wards WHERE id=$1::uuid AND facility_id=$2::uuid FOR SHARE', [data.wardId, found.rows[0].facility_id]);
      if (!ward.rowCount) throw new NotFoundError('The ICU bed ward must belong to its existing facility.');
    }
    if (data.locationId !== undefined && data.locationId !== null) {
      const location = await client.query('SELECT id FROM hms.locations WHERE id=$1::uuid AND facility_id=$2::uuid FOR SHARE', [data.locationId, found.rows[0].facility_id]);
      if (!location.rowCount) throw new NotFoundError('The ICU bed location must belong to its existing facility.');
    }
    return { overlayId: found.rows[0].id, physicalBedId: found.rows[0].bed_id };
  }, async (client, _actor, prepared) => {
    if (data.isActive === false) {
      const assigned = await client.query(`SELECT 1 FROM hms.icu_bed_assignments WHERE icu_bed_id=$1::uuid AND released_at IS NULL`, [prepared.overlayId]);
      if (assigned.rowCount) throw new ConflictError('An assigned ICU bed cannot be deactivated.');
    }
    const overlayFields = keys.filter((field) => !['wardId', 'roomId', 'locationId', 'operationalStatus', 'metadata'].includes(field));
    const physicalFields = keys.filter((field) => ['wardId', 'roomId', 'locationId', 'operationalStatus', 'metadata', 'bedNumber', 'bedType'].includes(field));
    if (physicalFields.length) {
      const physicalMap: Record<string, string> = { wardId: 'ward_id', roomId: 'room_id', locationId: 'location_id', operationalStatus: 'operational_status', metadata: 'metadata', bedNumber: 'bed_number', bedType: 'bed_type' };
      const physicalValues: unknown[] = [];
      const physicalSets = physicalFields.map((field) => {
        physicalValues.push(data[field] ?? null);
        return `${physicalMap[field]}=$${physicalValues.length}${field === 'metadata' ? '::jsonb' : ''}`;
      });
      physicalValues.push(prepared.physicalBedId);
      await client.query(`UPDATE hms.beds SET ${physicalSets.join(',')} WHERE id=$${physicalValues.length}::uuid`, physicalValues.map((value, index) => physicalFields[index] === 'metadata' ? JSON.stringify(value) : value));
    }
    const overlayValues: unknown[] = [];
    const overlaySets = overlayFields.map((field) => {
      overlayValues.push(data[field] ?? null);
      return `${fieldMap[field]}=$${overlayValues.length}`;
    });
    if (overlaySets.length) {
      overlayValues.push(prepared.overlayId);
      await client.query(`UPDATE hms.icu_beds SET ${overlaySets.join(',')} WHERE id=$${overlayValues.length}::uuid`, overlayValues);
    }
    return outcome({ id: prepared.overlayId as string }, 'icu_bed');
  }, 'icu.bed.update', true);
  return getIcuBed(scope, result.id);
}

export async function createIcuBed(scope: IcuScope, input: unknown, key: string) {
  const parsed = createBedSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU bed data.', parsed.error.flatten());
  const data: CreateBedInput = parsed.data;
  const result = await mutate(scope, key || undefined, 'icu.bed.create', data, 'icu_bed', async (client) => {
    if (data.icuUnitId) {
      const unit = await client.query<{ id: string; facility_id: string }>(`
        SELECT u.id,u.facility_id FROM hms.icu_units u JOIN hms.facilities f ON f.id=u.facility_id
        WHERE u.id=$1::uuid AND f.organization_id=$2::uuid AND u.is_active FOR UPDATE OF u
      `, [data.icuUnitId, scope.organizationId]);
      if (!unit.rows[0]) throw new NotFoundError('Active ICU unit was not found in this organization.');
      return { facilityId: unit.rows[0].facility_id, unitId: unit.rows[0].id };
    }
    const units = await client.query<{ id: string; facility_id: string }>(`
      SELECT u.id,u.facility_id FROM hms.wards w JOIN hms.facilities f ON f.id=w.facility_id
      JOIN hms.icu_units u ON u.facility_id=w.facility_id
      WHERE w.id=$1::uuid AND f.organization_id=$2::uuid AND lower(coalesce(w.ward_type,''))='icu'
        AND u.is_active AND (u.location_id IS NULL OR w.location_id IS NULL OR u.location_id=w.location_id)
      ORDER BY u.id LIMIT 2 FOR UPDATE OF u
    `, [data.wardId, scope.organizationId]);
    if (!units.rows[0]) throw new NotFoundError('No active ICU unit matched this ICU ward.');
    if (units.rows.length > 1) throw new ValidationError('Provide icuUnitId when the ICU ward matches multiple active units.');
    return { facilityId: units.rows[0].facility_id, unitId: units.rows[0].id };
  }, async (client, _actor, prepared) => {
    let physicalBedId = data.bedId;
    if (physicalBedId) {
      const bed = await client.query('SELECT b.id FROM hms.beds b JOIN hms.wards w ON w.id=b.ward_id WHERE b.id=$1::uuid AND w.facility_id=$2::uuid FOR UPDATE OF b', [physicalBedId, prepared.facilityId]);
      if (!bed.rowCount) throw new NotFoundError('Physical bed was not found in the ICU facility.');
    } else {
      const ward = await client.query<{ id: string }>(`
        SELECT w.id FROM hms.wards w WHERE w.id=$1::uuid AND w.facility_id=$2::uuid
          AND lower(coalesce(w.ward_type,''))='icu' FOR UPDATE
      `, [data.wardId, prepared.facilityId]);
      if (!ward.rows[0]) throw new NotFoundError('An ICU ward was not found in the selected facility.');
      const physical = await client.query<{ id: string }>(`
        INSERT INTO hms.beds (ward_id, room_id, location_id, bed_number, bed_type, operational_status, active, metadata)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, true, $7::jsonb) RETURNING id
      `, [ward.rows[0].id, data.roomId ?? null, data.locationId ?? null, data.bedNumber, data.bedType ?? null,
        data.operationalStatus ?? 'available', JSON.stringify(data.metadata ?? {})]);
      physicalBedId = physical.rows[0].id;
    }
    if (data.bedId && (data.operationalStatus !== undefined || data.metadata !== undefined)) {
      const sets: string[] = [];
      const values: unknown[] = [];
      if (data.operationalStatus !== undefined) { values.push(data.operationalStatus); sets.push(`operational_status=$${values.length}`); }
      if (data.metadata !== undefined) { values.push(JSON.stringify(data.metadata)); sets.push(`metadata=$${values.length}::jsonb`); }
      values.push(physicalBedId);
      await client.query(`UPDATE hms.beds SET ${sets.join(',')} WHERE id=$${values.length}::uuid`, values);
    }
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.icu_beds
        (icu_unit_id, bed_id, bed_number, bed_type, monitoring_level, has_cardiac_monitor,
         has_ventilator, has_oxygen, has_suction, status, notes, is_active)
      VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, 'available', $10, $11)
      RETURNING id
    `, [prepared.unitId, physicalBedId, data.bedNumber, data.bedType ?? null, data.monitoringLevel ?? null, data.hasCardiacMonitor, data.hasVentilator, data.hasOxygen, data.hasSuction, data.notes ?? null, data.isActive]);
    return outcome(inserted.rows[0], 'icu_bed');
  }, 'icu.bed.create', true);
  return getIcuBed(scope, result.id);
}

export async function getIcuStay(scope: IcuScope, stayId: string) {
  const result = await query(`
    SELECT s.*, u.name AS unit_name, b.bed_number, a.admission_number,
      NULLIF(btrim(coalesce(NULLIF(btrim(p.preferred_name), ''), concat_ws(' ', p.first_name, p.middle_name, p.last_name))), '') AS patient_name,
      p.medical_record_number
    FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
    JOIN hms.icu_units u ON u.id=s.icu_unit_id
    LEFT JOIN hms.icu_beds b ON b.id=s.icu_bed_id
    LEFT JOIN hms.admissions a ON a.id=s.admission_id
    LEFT JOIN hms.patients p ON p.id=s.patient_id
    WHERE s.id=$1::uuid AND f.organization_id=$2::uuid
  `, [stayId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU stay was not found in this organization.');
  return result.rows[0];
}

function mapLegacyAdmissionRow(row: Record<string, unknown>) {
  return mapIcuAdmissionRowToDomain({
    id: row.id as string,
    encounter_id: row.encounter_id as string,
    patient_id: row.patient_id as string,
    admission_number: row.admission_number as string,
    admitted_by_staff_id: row.admitted_by_staff_id as string | null,
    admission_type: row.admission_type as string | null,
    admission_source: row.admission_source as string | null,
    admission_reason: row.admission_reason as string | null,
    admitted_at: row.admitted_at as Date | string,
    expected_discharge_at: row.expected_discharge_at as Date | string | null,
    discharged_at: row.discharged_at as Date | string | null,
    discharge_disposition: row.discharge_disposition as string | null,
    status: row.status as string,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    created_at: row.created_at as Date | string,
    updated_at: row.updated_at as Date | string,
  } as Parameters<typeof mapIcuAdmissionRowToDomain>[0]);
}

const legacyAdmissionProjection = `
  s.id,s.encounter_id,s.patient_id,a.admission_number,a.admitted_by_staff_id,
  a.admission_type,a.admission_source,a.admission_reason,s.admission_datetime AS admitted_at,
  a.expected_discharge_at,s.discharge_datetime AS discharged_at,a.discharge_disposition,
  s.status,s.created_at,s.updated_at,s.acuity_level,s.attending_staff_id,u.location_id,
  (COALESCE(a.metadata,'{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
    'icu',true,'acuityLevel',s.acuity_level,'attendingIcuStaffId',s.attending_staff_id,
    'icuLocationId',u.location_id
  ))) AS metadata`;

export async function getLegacyIcuAdmission(scope: IcuScope, id: string) {
  const result = await query(`
    SELECT ${legacyAdmissionProjection}
    FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
    JOIN hms.admissions a ON a.id=s.admission_id JOIN hms.icu_units u ON u.id=s.icu_unit_id
    WHERE (s.id=$1::uuid OR s.admission_id=$1::uuid) AND f.organization_id=$2::uuid
    ORDER BY (s.id=$1::uuid) DESC LIMIT 1
  `, [id, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU admission was not found in this organization.');
  return mapLegacyAdmissionRow(result.rows[0]);
}

export async function searchLegacyIcuAdmissions(scope: IcuScope, filters: SearchIcuAdmissionsDto & { facilityId?: string }) {
  const result = await query(`
    SELECT ${legacyAdmissionProjection}
    FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
    JOIN hms.admissions a ON a.id=s.admission_id JOIN hms.icu_units u ON u.id=s.icu_unit_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR s.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR s.patient_id=$3::uuid) AND ($4::uuid IS NULL OR s.encounter_id=$4::uuid)
      AND ($5::text IS NULL OR a.admission_number ILIKE '%'||$5||'%')
      AND ($6::text IS NULL OR COALESCE(a.metadata->>'icuAdmissionType',a.admission_type)=$6)
      AND ($7::text IS NULL OR s.status=$7)
      AND ($8::text IS NULL OR s.acuity_level=$8)
      AND ($9::text IS NULL OR COALESCE(a.metadata->>'attendingIcuStaffId',s.attending_staff_id::text)=$9)
      AND ($10::text IS NULL OR COALESCE(a.metadata->>'icuLocationId',u.location_id::text)=$10)
    ORDER BY s.admission_datetime DESC,s.id LIMIT $11 OFFSET $12
  `, [scope.organizationId, filters.facilityId ?? null, filters.patientId ?? null, filters.encounterId ?? null,
    filters.admissionNumber ?? null, filters.admissionType ?? null, filters.status ?? null, filters.acuityLevel ?? null,
    filters.attendingIcuStaffId ?? null, filters.icuLocationId ?? null, filters.limit ?? 50, filters.offset ?? 0]);
  return result.rows.map(mapLegacyAdmissionRow);
}

export async function updateIcuAdmissionCompatibility(
  scope: IcuScope,
  id: string,
  input: UpdateIcuAdmissionDto & { expectedVersion?: number },
  key: string,
) {
  const result = await mutate(scope, key || undefined, 'icu.legacy.admission.update', { id, input }, 'icu_stay', async (client) => {
    const reference = await client.query<{ id: string }>(`
      SELECT s.id FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
      WHERE (s.id=$1::uuid OR s.admission_id=$1::uuid) AND f.organization_id=$2::uuid
      ORDER BY (s.id=$1::uuid) DESC LIMIT 1
    `, [id, scope.organizationId]);
    if (!reference.rows[0]) throw new NotFoundError('ICU admission was not found in this organization.');
    const stay = await lockStayAndBeds(client, scope, reference.rows[0].id);
    const ventilatorIds = await lockStayVentilators(client, stay);
    const admission = await client.query<{ id: string; metadata: Record<string, unknown>; admission_reason: string | null; discharge_disposition: string | null }>(`
      SELECT a.id,a.metadata,a.admission_reason,a.discharge_disposition FROM hms.admissions a WHERE a.id=$1::uuid FOR UPDATE
    `, [stay.admission_id]);
    if (!admission.rows[0]) throw new NotFoundError('Shared admission was not found for this ICU stay.');
    return { stay, ventilatorIds, admission: admission.rows[0] };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const admission = prepared.admission as { id: string; metadata: Record<string, unknown>; admission_reason: string | null; discharge_disposition: string | null };
    const ventilatorIds = prepared.ventilatorIds as string[];
    if (input.expectedVersion !== undefined && input.expectedVersion !== stay.version) throw new ConflictError('ICU stay version is stale. Reload the admission and retry.');
    if ((input.patientId && input.patientId !== stay.patient_id) || (input.encounterId && input.encounterId !== stay.encounter_id)) {
      throw new ValidationError('Patient and encounter identity cannot be changed for an ICU stay.');
    }
    let metadata = { ...(admission.metadata ?? {}), ...(input.metadata ?? {}) };
    const legacyMetadataMap: Record<string, string> = {
      icuReason: 'icuReason', acuityLevel: 'acuityLevel', admissionSourceDetail: 'admissionSourceDetail',
      referringDepartmentId: 'referringDepartmentId', admittingIcuStaffId: 'admittingIcuStaffId',
      attendingIcuStaffId: 'attendingIcuStaffId', icuAdmissionType: 'icuAdmissionType', isolationRequired: 'isolationRequired',
      isolationType: 'isolationType', ventilatorySupport: 'ventilatorySupport', hemodynamicSupport: 'hemodynamicSupport',
      monitoringLevel: 'monitoringLevel', codeStatus: 'codeStatus', secondaryDiagnoses: 'secondaryDiagnoses',
      careIntensity: 'careIntensity', bedAssignmentId: 'bedAssignmentId', icuLocationId: 'icuLocationId',
      transferFromLocationId: 'transferFromLocationId', transferToLocationId: 'transferToLocationId',
      expectedIcuDurationHours: 'expectedIcuDurationHours', specialRequirements: 'specialRequirements',
    };
    for (const [field, metadataKey] of Object.entries(legacyMetadataMap)) if (input[field as keyof typeof input] !== undefined) metadata[metadataKey] = input[field as keyof typeof input];
    metadata = { ...metadata, icu: true };
    const admissionColumns: Record<string, string> = {
      admissionNumber: 'admission_number', admissionType: 'admission_type', admissionSource: 'admission_source',
      admissionReason: 'admission_reason', admittedAt: 'admitted_at', expectedDischargeAt: 'expected_discharge_at',
      dischargeDisposition: 'discharge_disposition',
    };
    const admissionFields = Object.keys(admissionColumns).filter((field) => input[field as keyof typeof input] !== undefined);
    const admissionValues: unknown[] = [];
    const admissionSets = admissionFields.map((field) => {
      admissionValues.push(input[field as keyof typeof input] ?? null);
      return `${admissionColumns[field]}=$${admissionValues.length}${['admittedAt','expectedDischargeAt'].includes(field) ? '::timestamptz' : ''}`;
    });
    admissionValues.push(JSON.stringify(metadata));
    admissionSets.push(`metadata=$${admissionValues.length}::jsonb`);
    admissionValues.push(admission.id);
    await client.query(`UPDATE hms.admissions SET ${admissionSets.join(',')},updated_at=now() WHERE id=$${admissionValues.length}::uuid`, admissionValues);

    const stayFields: Record<string, string> = {
      admittedAt: 'admission_datetime', admissionReason: 'admission_reason',
      primaryDiagnosis: 'primary_diagnosis', acuityLevel: 'acuity_level', attendingIcuStaffId: 'attending_staff_id',
    };
    const stayNames = Object.keys(stayFields).filter((field) => input[field as keyof typeof input] !== undefined);
    let currentStay = stay;
    if (stayNames.length) {
      const values: unknown[] = [];
      const sets = stayNames.map((field) => {
        values.push(input[field as keyof typeof input] ?? null);
        return `${stayFields[field]}=$${values.length}${field === 'admittedAt' ? '::timestamptz' : field === 'attendingIcuStaffId' ? '::uuid' : ''}`;
      });
      values.push(stay.id);
      const updated = await client.query<StayRow>(`UPDATE hms.icu_stays SET ${sets.join(',')},version=version+1,updated_at=now() WHERE id=$${values.length}::uuid RETURNING *`, values);
      currentStay = updated.rows[0];
    }

    if (input.status && input.status !== currentStay.status) {
      const allowedStatus = ['planned','awaiting_admission','admitted','active','discharge_pending','transferred','discharged','deceased','cancelled'];
      if (!allowedStatus.includes(input.status)) throw new ValidationError('Unsupported ICU admission status.');
      const target = input.status as IcuStayStatus;
      if (!canTransitionIcuStay(currentStay.status, target)) throw new ConflictError(`Invalid ICU stay lifecycle transition: ${currentStay.status} -> ${target}`);
      if (target === 'transferred') throw new ValidationError('Use the dedicated transfer-out lifecycle action for ICU transfers.');
      if (target === 'cancelled') {
        const reason = input.icuReason ?? input.admissionReason ?? admission.admission_reason ?? stay.admission_reason;
        if (!reason) throw new ValidationError('A cancellation reason is required when cancelling an ICU admission.');
        const activeVentilators = await client.query<{ id: string; ventilator_id: string }>(`SELECT id,ventilator_id FROM hms.ventilator_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
        for (const assignment of activeVentilators.rows) {
          if (!ventilatorIds.includes(assignment.ventilator_id)) throw new ConflictError('Ventilator assignment changed while processing the request.');
          await client.query(`UPDATE hms.ventilator_assignments SET released_at=now(),released_by=$2::uuid WHERE id=$1::uuid`, [assignment.id, actor.staffId]);
          await client.query(`UPDATE hms.ventilators SET status='available',current_icu_bed_id=NULL,updated_at=now() WHERE id=$1::uuid`, [assignment.ventilator_id]);
        }
        const bedAssignment = await client.query<{ id: string }>(`SELECT id FROM hms.icu_bed_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
        if (bedAssignment.rows[0]) {
          await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(),released_by=$2::uuid WHERE id=$1::uuid`, [bedAssignment.rows[0].id, actor.userId]);
          await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid`, [stay.icu_bed_id]);
        }
        await client.query(`UPDATE hms.icu_stay_staff_assignments SET ends_at=now() WHERE icu_stay_id=$1::uuid AND ends_at IS NULL`, [stay.id]);
        const cancelled = await client.query<StayRow>(`UPDATE hms.icu_stays SET status='cancelled',cancellation_reason=$2,icu_bed_id=NULL,version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING *`, [stay.id,reason]);
        currentStay = cancelled.rows[0];
      } else
      if (['discharged','deceased'].includes(target)) {
        const reason = input.icuReason ?? input.admissionReason ?? admission.admission_reason ?? stay.admission_reason;
        const destination = target === 'deceased' ? 'deceased' : input.dischargeDisposition ?? admission.discharge_disposition;
        if (!reason) throw new ValidationError('A discharge reason is required when changing an ICU admission to a terminal status.');
        if (!destination) throw new ValidationError('dischargeDisposition is required when discharging an ICU admission.');
        const at = input.dischargedAt ?? new Date().toISOString();
        const activeVentilators = await client.query<{ id: string; ventilator_id: string }>(`SELECT id,ventilator_id FROM hms.ventilator_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
        for (const assignment of activeVentilators.rows) {
          if (!ventilatorIds.includes(assignment.ventilator_id)) throw new ConflictError('Ventilator assignment changed while processing the request.');
          await client.query(`UPDATE hms.ventilator_assignments SET released_at=$2::timestamptz,released_by=$3::uuid WHERE id=$1::uuid`, [assignment.id, at, actor.staffId]);
          await client.query(`UPDATE hms.ventilators SET status='available',current_icu_bed_id=NULL,updated_at=now() WHERE id=$1::uuid`, [assignment.ventilator_id]);
        }
        const bedAssignment = await client.query<{ id: string }>(`SELECT id FROM hms.icu_bed_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
        if (bedAssignment.rows[0]) {
          await client.query(`UPDATE hms.icu_bed_assignments SET released_at=$2::timestamptz,released_by=$3::uuid WHERE id=$1::uuid`, [bedAssignment.rows[0].id, at, actor.userId]);
          await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid`, [stay.icu_bed_id]);
        }
        await client.query(`UPDATE hms.icu_stay_staff_assignments SET ends_at=$2::timestamptz WHERE icu_stay_id=$1::uuid AND ends_at IS NULL`, [stay.id, at]);
        const terminal = await client.query<StayRow>(`UPDATE hms.icu_stays SET status=$2,discharge_datetime=$3::timestamptz,discharge_reason=$4,discharge_destination=$5,icu_bed_id=NULL,version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING *`, [stay.id,target,at,reason,destination]);
        currentStay = terminal.rows[0];
      } else {
        const changed = await client.query<StayRow>(`UPDATE hms.icu_stays SET status=$2,version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING *`, [stay.id,target]);
        currentStay = changed.rows[0];
      }
    }
    return outcome(currentStay, 'icu_stay', currentStay.patient_id, currentStay.encounter_id);
  }, 'icu.legacy.admission.update', true);
  return getLegacyIcuAdmission(scope, result.id);
}

export async function searchIcuStays(scope: IcuScope, facilityId?: string, status?: string, patientId?: string) {
  const result = await query(`
    SELECT s.*, u.name AS unit_name, b.bed_number,
      -- names for the list (staff never read record IDs)
      NULLIF(btrim(coalesce(NULLIF(btrim(p.preferred_name), ''), concat_ws(' ', p.first_name, p.middle_name, p.last_name))), '') AS patient_name,
      p.medical_record_number
    FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
    JOIN hms.icu_units u ON u.id=s.icu_unit_id
    LEFT JOIN hms.patients p ON p.id=s.patient_id
    LEFT JOIN hms.icu_beds b ON b.id=s.icu_bed_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR s.facility_id=$2::uuid)
      AND ($3::text IS NULL OR s.status=$3) AND ($4::uuid IS NULL OR s.patient_id=$4::uuid)
    ORDER BY s.admission_datetime DESC, s.id LIMIT 100
  `, [scope.organizationId, facilityId ?? null, status ?? null, patientId ?? null]);
  return result.rows;
}

export async function createIcuStay(scope: IcuScope, input: unknown, key: string) {
  const parsed = createStaySchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU stay data.', parsed.error.flatten());
  const data: CreateStayInput = parsed.data;
  return mutate(scope, key, 'icu.stay.create', data, 'icu_stay', async (client) => {
    await ensureFacility(client, data.facilityId, scope.organizationId);
    const encounter = await client.query<{ facility_id: string }>(`
      SELECT e.facility_id FROM hms.encounters e JOIN hms.patients p ON p.id=e.patient_id
      WHERE e.id=$1::uuid AND e.patient_id=$2::uuid AND p.organization_id=$3::uuid FOR SHARE OF e,p
    `, [data.encounterId, data.patientId, scope.organizationId]);
    if (!encounter.rows[0] || encounter.rows[0].facility_id !== data.facilityId) throw new NotFoundError('Patient and encounter were not found in the selected facility.');
    const unit = await client.query('SELECT 1 FROM hms.icu_units WHERE id=$1::uuid AND facility_id=$2::uuid AND is_active FOR SHARE', [data.icuUnitId, data.facilityId]);
    if (!unit.rowCount) throw new NotFoundError('Active ICU unit was not found in the selected facility.');
    if (data.admissionId) {
      const admission = await client.query('SELECT 1 FROM hms.admissions WHERE id=$1::uuid AND patient_id=$2::uuid AND encounter_id=$3::uuid', [data.admissionId, data.patientId, data.encounterId]);
      if (!admission.rowCount) throw new NotFoundError('Shared admission was not found for this patient and encounter.');
    }
    return {};
  }, async (client, actor) => {
    const inserted = await client.query<StayRow>(`
      INSERT INTO hms.icu_stays
        (facility_id, patient_id, encounter_id, admission_id, icu_unit_id, icu_bed_id,
         stay_number, admission_datetime, admission_source, admission_reason,
         primary_diagnosis, acuity_level, attending_staff_id, admitting_staff_id,
         status, version, created_by)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, NULL,
        $6, $7::timestamptz, $8, $9, $10, $11, $12::uuid, $13::uuid, $14, 1, $15::uuid)
      RETURNING *
    `, [data.facilityId, data.patientId, data.encounterId, data.admissionId ?? null, data.icuUnitId,
      data.stayNumber, data.admissionDatetime, data.admissionSource ?? null, data.admissionReason ?? null,
      data.primaryDiagnosis ?? null, data.acuityLevel ?? null, data.attendingStaffId ?? null, actor.staffId, data.status, actor.userId]);
    const row = inserted.rows[0];
    if (data.icuBedId) await assignBedInTransaction(client, scope, actor, row, data.icuBedId, 'Initial ICU bed assignment', null);
    const current = await getStayInTransaction(client, scope, row.id);
    return outcome(current, 'icu_stay', current.patient_id, current.encounter_id);
  });
}

/** Compatibility adapter for the existing /icu-admissions API. The shared admission remains shared,
 * while ICU lifecycle and clinical state are persisted only in icu_stays and related ICU tables. */
export async function createIcuAdmissionCompatibility(scope: IcuScope, input: unknown, key: string) {
  const parsed = createIcuAdmissionSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU admission data.', parsed.error.flatten());
  const data = parsed.data;
  const body = input as Record<string, unknown>;
  const explicitUnitId = typeof body.icuUnitId === 'string' ? body.icuUnitId : undefined;
  const requestedFacilityId = typeof body.facilityId === 'string' ? body.facilityId : undefined;
  const requestedBedId = typeof body.icuBedId === 'string' ? body.icuBedId : undefined;
  const icuMetadata = {
    ...(data.metadata ?? {}), icu: true,
    icuReason: data.icuReason ?? null,
    acuityLevel: data.acuityLevel ?? null,
    admissionSourceDetail: data.admissionSourceDetail ?? null,
    referringDepartmentId: data.referringDepartmentId ?? null,
    admittingIcuStaffId: data.admittingIcuStaffId ?? null,
    attendingIcuStaffId: data.attendingIcuStaffId ?? null,
    icuAdmissionType: data.icuAdmissionType ?? null,
    isolationRequired: data.isolationRequired ?? null,
    isolationType: data.isolationType ?? null,
    ventilatorySupport: data.ventilatorySupport ?? null,
    hemodynamicSupport: data.hemodynamicSupport ?? null,
    monitoringLevel: data.monitoringLevel ?? null,
    codeStatus: data.codeStatus ?? null,
    secondaryDiagnoses: data.secondaryDiagnoses ?? null,
    careIntensity: data.careIntensity ?? null,
    bedAssignmentId: data.bedAssignmentId ?? null,
    icuLocationId: data.icuLocationId ?? null,
    transferFromLocationId: data.transferFromLocationId ?? null,
    transferToLocationId: data.transferToLocationId ?? null,
    expectedIcuDurationHours: data.expectedIcuDurationHours ?? null,
    specialRequirements: data.specialRequirements ?? null,
  };
  const created = await mutate(scope, key || undefined, 'icu.admission.create', { ...data, explicitUnitId, requestedFacilityId, requestedBedId }, 'icu_stay', async (client) => {
    const encounter = await client.query<{ facility_id: string }>(`
      SELECT e.facility_id FROM hms.encounters e
      JOIN hms.patients p ON p.id=e.patient_id
      JOIN hms.facilities f ON f.id=e.facility_id
      WHERE e.id=$1::uuid AND e.patient_id=$2::uuid AND p.organization_id=$3::uuid
        AND f.organization_id=$3::uuid FOR UPDATE OF e
    `, [data.encounterId, data.patientId, scope.organizationId]);
    if (!encounter.rows[0]) throw new NotFoundError('Patient and encounter were not found in this organization.');
    const facilityId = encounter.rows[0].facility_id;
    if (requestedFacilityId && requestedFacilityId !== facilityId) throw new NotFoundError('Encounter was not found in the requested facility.');
    let units;
    if (explicitUnitId) {
      const unit = await client.query<{ id: string }>('SELECT id FROM hms.icu_units WHERE id=$1::uuid AND facility_id=$2::uuid', [explicitUnitId, facilityId]);
      units = unit.rows;
    } else {
      units = (await client.query<{ id: string }>(`
        SELECT id FROM hms.icu_units WHERE facility_id=$1::uuid
          AND ($2::uuid IS NULL OR location_id=$2::uuid OR location_id IS NULL)
        ORDER BY id LIMIT 2
      `, [facilityId, data.icuLocationId ?? null])).rows;
    }
    if (!units[0]) throw new NotFoundError('An active ICU unit was not found in the encounter facility.');
    if (!explicitUnitId && units.length !== 1) throw new ValidationError('Provide icuUnitId when the facility has more than one matching ICU unit.');
    if (requestedBedId) {
      const bed = await client.query('SELECT id FROM hms.icu_beds WHERE id=$1::uuid AND icu_unit_id=$2::uuid FOR SHARE', [requestedBedId, units[0].id]);
      if (!bed.rowCount) throw new NotFoundError('ICU bed was not found in the selected unit.');
    }
    return { facilityId, unitId: units[0].id, requestedBedId };
  }, async (client, actor, prepared) => {
    const duplicate = await client.query('SELECT 1 FROM hms.admissions WHERE encounter_id=$1::uuid', [data.encounterId]);
    if (duplicate.rowCount) throw new ConflictError('This encounter already has a shared admission.');
    const activeUnit = await client.query('SELECT 1 FROM hms.icu_units WHERE id=$1::uuid AND facility_id=$2::uuid AND is_active FOR UPDATE', [prepared.unitId, prepared.facilityId]);
    if (!activeUnit.rowCount) throw new NotFoundError('An active ICU unit was not found in the encounter facility.');
    const sharedAdmission = await client.query<{ id: string }>(`
      INSERT INTO hms.admissions (
        encounter_id, patient_id, admission_number, admitted_by_staff_id, admission_type,
        admission_source, admission_reason, admitted_at, expected_discharge_at,
        discharge_disposition, status, metadata
      ) VALUES ($1::uuid,$2::uuid,$3,$4::uuid,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10,'admitted',$11::jsonb)
      RETURNING id
    `, [data.encounterId, data.patientId, data.admissionNumber, actor.staffId,
      data.admissionType ?? 'icu', data.admissionSource ?? null, data.admissionReason ?? data.icuReason ?? null,
      data.admittedAt, data.expectedDischargeAt ?? null, data.dischargeDisposition ?? null, JSON.stringify(icuMetadata)]);
    const stay = await client.query<StayRow>(`
      INSERT INTO hms.icu_stays (
        facility_id,patient_id,encounter_id,admission_id,icu_unit_id,icu_bed_id,stay_number,
        admission_datetime,admission_source,admission_reason,primary_diagnosis,acuity_level,
        attending_staff_id,admitting_staff_id,status,version,created_by
      ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,NULL,$6,$7::timestamptz,$8,$9,$10,$11,$12::uuid,$13::uuid,'awaiting_admission',1,$14::uuid)
      RETURNING *
    `, [prepared.facilityId, data.patientId, data.encounterId, sharedAdmission.rows[0].id, prepared.unitId,
      data.admissionNumber, data.admittedAt, data.admissionSource ?? null, data.admissionReason ?? data.icuReason ?? null,
      data.primaryDiagnosis ?? null, data.acuityLevel ?? null, data.attendingIcuStaffId ?? null, actor.staffId, actor.userId]);
    const stayRow = stay.rows[0];
    await client.query(`UPDATE hms.icu_stays SET status='admitted',version=version+1,updated_at=now() WHERE id=$1::uuid`, [stayRow.id]);
    if (prepared.requestedBedId) await assignBedInTransaction(client, scope, actor, stayRow, prepared.requestedBedId as string, 'Initial ICU admission bed', null);
    return { ...outcome(stayRow, 'icu_stay', stayRow.patient_id, stayRow.encounter_id), admissionId: sharedAdmission.rows[0].id, status: 'admitted', version: prepared.requestedBedId ? 3 : 2 };
  }, 'icu.admission.create', true);
  return getLegacyIcuAdmission(scope, created.id);
}

async function lockStayAndBeds(client: PoolClient, scope: IcuScope, stayId: string, bedIds: string[] = []) {
  const stay = await getStayInTransaction(client, scope, stayId, true);
  const ordered = [...new Set([stay.icu_bed_id, ...bedIds].filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
  if (ordered.length) {
    const locks = await client.query<{ id: string }>(`
      SELECT ib.id FROM hms.icu_beds ib JOIN hms.icu_units u ON u.id=ib.icu_unit_id
      JOIN hms.facilities f ON f.id=u.facility_id
      WHERE ib.id=ANY($1::uuid[]) AND f.organization_id=$2::uuid
      ORDER BY ib.id FOR UPDATE OF ib
    `, [ordered, scope.organizationId]);
    if (locks.rowCount !== ordered.length) throw new NotFoundError('One or more ICU beds were not found in this organization.');
  }
  return stay;
}

async function lockStayVentilators(client: PoolClient, stay: StayRow, additionalIds: string[] = []): Promise<string[]> {
  const active = await client.query<{ ventilator_id: string }>(`
    SELECT ventilator_id FROM hms.ventilator_assignments
    WHERE icu_stay_id=$1::uuid AND released_at IS NULL
  `, [stay.id]);
  const ids = [...new Set([...active.rows.map((row) => row.ventilator_id), ...additionalIds])].sort((a, b) => a.localeCompare(b));
  if (ids.length) {
    const locked = await client.query<{ id: string }>(`
      SELECT id FROM hms.ventilators WHERE id=ANY($1::uuid[]) AND facility_id=$2::uuid ORDER BY id FOR UPDATE
    `, [ids, stay.facility_id]);
    if (locked.rowCount !== ids.length) throw new NotFoundError('An assigned ventilator was not found in this stay facility.');
  }
  return ids;
}

async function assignBedInTransaction(
  client: PoolClient,
  scope: IcuScope,
  actor: Actor,
  stay: StayRow,
  newBedId: string,
  reason: string | null,
  notes: string | null,
): Promise<void> {
  const bed = await client.query<{ icu_unit_id: string; status: string; physical_active: boolean; operational_status: string }>(`
    SELECT ib.icu_unit_id, ib.status, b.active AS physical_active, b.operational_status
    FROM hms.icu_beds ib JOIN hms.beds b ON b.id=ib.bed_id
    JOIN hms.icu_units u ON u.id=ib.icu_unit_id JOIN hms.facilities f ON f.id=u.facility_id
    WHERE ib.id=$1::uuid AND f.organization_id=$2::uuid AND u.facility_id=$3::uuid AND ib.is_active
    FOR UPDATE OF ib,b
  `, [newBedId, scope.organizationId, stay.facility_id]);
  if (!bed.rows[0]) throw new NotFoundError('Active ICU bed was not found in this stay facility.');
  const current = await client.query<{ id: string; icu_bed_id: string }>(`
    SELECT id, icu_bed_id FROM hms.icu_bed_assignments
    WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE
  `, [stay.id]);
  if (!bed.rows[0].physical_active || bed.rows[0].operational_status !== 'available') {
    throw new ConflictError('The linked physical bed is inactive or not operationally available.');
  }
  if (current.rows[0]?.icu_bed_id === newBedId) return;
  if (bed.rows[0].status !== 'available' && !current.rows.some((assignment) => assignment.icu_bed_id === newBedId)) {
    throw new ConflictError('The ICU bed is not available.');
  }
  if (current.rows[0]) {
    await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(), released_by=$2::uuid WHERE id=$1::uuid`, [current.rows[0].id, actor.userId]);
  }
  await client.query(`
    INSERT INTO hms.icu_bed_assignments (icu_stay_id, icu_bed_id, assigned_at, assigned_by, reason, notes)
    VALUES ($1::uuid, $2::uuid, now(), $3::uuid, $4, $5)
  `, [stay.id, newBedId, actor.userId, reason, notes]);
  await client.query(`UPDATE hms.icu_beds SET status='occupied' WHERE id=$1::uuid`, [newBedId]);
  if (current.rows[0]) await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid AND id<>$2::uuid`, [current.rows[0].icu_bed_id, newBedId]);
  await client.query(`UPDATE hms.icu_stays SET icu_bed_id=$2::uuid, icu_unit_id=$3::uuid, version=version+1, updated_at=now() WHERE id=$1::uuid`, [stay.id, newBedId, bed.rows[0].icu_unit_id]);
}

export async function actOnIcuStay(scope: IcuScope, stayId: string, input: unknown, key: string) {
  const parsed = stayActionSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU stay action.', parsed.error.flatten());
  const action = parsed.data as StayActionInput;
  const bedIds = action.action === 'assign-bed' ? [action.icuBedId] : [];
  const auditValues = action.action === 'discharge' || action.action === 'transfer-out'
    ? {
      reason: action.reason,
      destination: action.destination,
      ...(action.action === 'transfer-out' ? { sharedTransferId: action.transferId } : {}),
    }
    : {};
  return mutate(scope, key, `icu.stay.${action.action}`, { stayId, action }, 'icu_stay', async (client) => {
    const stay = await lockStayAndBeds(client, scope, stayId, bedIds);
    let additionalVentilatorIds: string[] = action.action === 'assign-ventilator' ? [action.ventilatorId] : [];
    if (action.action === 'release-ventilator') {
      const assigned = await client.query<{ ventilator_id: string }>(`
        SELECT va.ventilator_id FROM hms.ventilator_assignments va
        WHERE va.id=$1::uuid AND va.icu_stay_id=$2::uuid
      `, [action.assignmentId, stay.id]);
      if (!assigned.rows[0]) throw new NotFoundError('Open ventilator assignment was not found for this stay.');
      additionalVentilatorIds = [assigned.rows[0].ventilator_id];
    }
    const ventilatorIds = await lockStayVentilators(client, stay, additionalVentilatorIds);
    return { stay, ventilatorIds };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const ventilatorIds = prepared.ventilatorIds as string[];
    if ('expectedVersion' in action && action.expectedVersion !== stay.version) throw new ConflictError('ICU stay version is stale. Reload the stay and retry.');
    if (action.action === 'assign-bed') {
      await assignBedInTransaction(client, scope, actor, stay, action.icuBedId, action.reason ?? null, action.notes ?? null);
      await client.query(`UPDATE hms.ventilators SET current_icu_bed_id=$2::uuid,updated_at=now() WHERE id=ANY($1::uuid[])`, [ventilatorIds, action.icuBedId]);
      const current = await getStayInTransaction(client, scope, stayId);
      return outcome(current, 'icu_stay', current.patient_id, current.encounter_id);
    }
    if (action.action === 'release-bed') {
      if (!stay.icu_bed_id) throw new ConflictError('The ICU stay has no assigned bed.');
      const assignment = await client.query<{ id: string }>(`SELECT id FROM hms.icu_bed_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stayId]);
      if (!assignment.rows[0]) throw new ConflictError('The ICU bed assignment is already released.');
      await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(), released_by=$2::uuid, notes=COALESCE($3,notes) WHERE id=$1::uuid`, [assignment.rows[0].id, actor.userId, action.notes ?? null]);
      await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid`, [stay.icu_bed_id]);
      await client.query(`UPDATE hms.icu_stays SET icu_bed_id=NULL, version=version+1, updated_at=now() WHERE id=$1::uuid`, [stay.id]);
      await client.query(`UPDATE hms.ventilators SET current_icu_bed_id=NULL,updated_at=now() WHERE id=ANY($1::uuid[])`, [ventilatorIds]);
      const current = await getStayInTransaction(client, scope, stay.id);
      return outcome(current, 'icu_stay', current.patient_id, current.encounter_id);
    }
    if (action.action === 'assign-staff') {
      const staff = await client.query('SELECT 1 FROM hms.staff WHERE id=$1::uuid AND organization_id=$2::uuid AND employment_status=\'active\' AND (termination_date IS NULL OR termination_date>current_date)', [action.staffId, scope.organizationId]);
      if (!staff.rowCount) throw new NotFoundError('Active staff member was not found in this organization.');
      const result = await client.query<{ id: string }>(`
        INSERT INTO hms.icu_stay_staff_assignments
          (icu_stay_id, staff_id, role, starts_at, assigned_by_user_id, assigned_by_staff_id, reason, context)
        VALUES ($1::uuid,$2::uuid,$3,COALESCE($4::timestamptz,now()),$5::uuid,$6::uuid,$7,$8) RETURNING id
      `, [stay.id, action.staffId, action.role, action.startsAt ?? null, actor.userId, actor.staffId, action.reason, action.context ?? null]);
      const version = await client.query<{ version: number }>(`UPDATE hms.icu_stays SET version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING version`, [stay.id]);
      return { ...outcome(result.rows[0], 'icu_stay_staff_assignment', stay.patient_id, stay.encounter_id), version: version.rows[0].version };
    }
    if (action.action === 'release-staff') {
      const assignment = await client.query<{ id: string }>(`
        UPDATE hms.icu_stay_staff_assignments a SET ends_at=COALESCE($3::timestamptz,now())
        FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
        WHERE a.id=$1::uuid AND a.icu_stay_id=s.id AND s.id=$2::uuid
          AND f.organization_id=$4::uuid AND a.ends_at IS NULL RETURNING a.id
      `, [action.assignmentId, stay.id, action.endsAt ?? null, scope.organizationId]);
      if (!assignment.rows[0]) throw new NotFoundError('Active ICU staff assignment was not found for this stay.');
      const version = await client.query<{ version: number }>(`UPDATE hms.icu_stays SET version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING version`, [stay.id]);
      return { ...outcome(assignment.rows[0], 'icu_stay_staff_assignment', stay.patient_id, stay.encounter_id), version: version.rows[0].version };
    }
    if (action.action === 'assign-ventilator') {
      if (!['admitted','active'].includes(stay.status)) throw new ConflictError('A ventilator can only be assigned to an admitted or active ICU stay.');
      const ventilator = await client.query<{ id: string; status: string }>(`SELECT v.id,v.status FROM hms.ventilators v WHERE v.id=$1::uuid AND v.facility_id=$2::uuid`, [action.ventilatorId, stay.facility_id]);
      if (!ventilator.rows[0]) throw new NotFoundError('Ventilator was not found in this stay facility.');
      if (!['available','ready'].includes(ventilator.rows[0].status)) throw new ConflictError('The ventilator is not available.');
      const assignment = await client.query<{ id: string }>(`
        INSERT INTO hms.ventilator_assignments
          (ventilator_id, icu_stay_id, patient_id, assigned_at, assigned_by, reason, notes)
        VALUES ($1::uuid,$2::uuid,$3::uuid,now(),$4::uuid,$5,$6) RETURNING id
      `, [action.ventilatorId, stay.id, stay.patient_id, actor.staffId, action.reason, action.notes ?? null]);
      await client.query(`UPDATE hms.ventilators SET status='in_use', current_icu_bed_id=$2::uuid, updated_at=now() WHERE id=$1::uuid`, [action.ventilatorId, stay.icu_bed_id]);
      const version = await client.query<{ version: number }>(`UPDATE hms.icu_stays SET version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING version`, [stay.id]);
      return { ...outcome(assignment.rows[0], 'ventilator_assignment', stay.patient_id, stay.encounter_id), version: version.rows[0].version };
    }
    if (action.action === 'release-ventilator') {
      const assignment = await client.query<{ id: string; ventilator_id: string }>(`
        SELECT va.id,va.ventilator_id FROM hms.ventilator_assignments va
        JOIN hms.icu_stays s ON s.id=va.icu_stay_id JOIN hms.facilities f ON f.id=s.facility_id
        WHERE va.id=$1::uuid AND va.icu_stay_id=$2::uuid AND f.organization_id=$3::uuid
          AND va.released_at IS NULL FOR UPDATE OF va
      `, [action.assignmentId, stay.id, scope.organizationId]);
      if (!assignment.rows[0]) throw new NotFoundError('Open ventilator assignment was not found for this stay.');
      if (!ventilatorIds.includes(assignment.rows[0].ventilator_id)) throw new ConflictError('Ventilator assignment changed while processing the request.');
      const releaseNotes = [`Release reason: ${action.reason.trim()}`, action.notes?.trim() ? `Additional notes: ${action.notes.trim()}` : null].filter((value): value is string => value !== null).join('\n');
      await client.query(`UPDATE hms.ventilator_assignments SET released_at=now(), released_by=$2::uuid, notes=concat_ws(E'\\n',NULLIF(notes,''),$3) WHERE id=$1::uuid`, [assignment.rows[0].id, actor.staffId, releaseNotes]);
      await client.query(`UPDATE hms.ventilators SET status='available', current_icu_bed_id=NULL, updated_at=now() WHERE id=$1::uuid`, [assignment.rows[0].ventilator_id]);
      const version = await client.query<{ version: number }>(`UPDATE hms.icu_stays SET version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING version`, [stay.id]);
      return { ...outcome(assignment.rows[0], 'ventilator_assignment', stay.patient_id, stay.encounter_id), version: version.rows[0].version };
    }

    const nextStatus: Partial<Record<StayActionInput['action'], IcuStayStatus>> = {
      'await-admission': 'awaiting_admission', admit: 'admitted', activate: 'active', cancel: 'cancelled', 'request-discharge': 'discharge_pending',
      'resume-care': 'active', discharge: 'discharged', death: 'deceased', 'transfer-out': 'transferred',
    };
    const target = nextStatus[action.action];
    if (!target) throw new ValidationError('Unsupported ICU stay action.');
    if (action.action === 'await-admission' && stay.status !== 'planned') {
      throw new ConflictError('Only a planned ICU stay can move to awaiting admission.');
    }
    assertIcuStayTransition(stay.status, target);
    const admissionId = stay.admission_id;
    if (target === 'admitted' && !stay.icu_bed_id) throw new ValidationError('Give the patient an ICU bed first, then admit them to ICU.'); // note 52
    if (target === 'admitted' && !admissionId) throw new ValidationError('A shared admissionId is required before admitting an ICU stay.');
    if (['discharged','deceased','transferred'].includes(target)) {
      const final = action as Extract<StayActionInput, { action: 'discharge' | 'death' | 'transfer-out' }>;
      if (action.action === 'transfer-out') {
        const transfer = await client.query<{
          id: string;
          status: string;
          admission_id: string | null;
          to_facility_id: string | null;
          to_department_id: string | null;
          to_location_id: string | null;
          to_bed_id: string | null;
          external_destination_name: string | null;
        }>(`
          SELECT pt.id,pt.status,pt.admission_id,pt.to_facility_id,pt.to_department_id,
            pt.to_location_id,pt.to_bed_id,pt.external_destination_name
          FROM hms.patient_transfers pt
          JOIN hms.facilities f ON f.id=pt.facility_id
          LEFT JOIN hms.facilities destination_facility ON destination_facility.id=pt.to_facility_id
          WHERE pt.id=$1::uuid AND pt.patient_id=$2::uuid AND pt.encounter_id=$3::uuid
            AND pt.facility_id=$4::uuid AND f.organization_id=$5::uuid
            AND COALESCE(pt.from_facility_id,pt.facility_id)=$4::uuid
            AND pt.admission_id IS NOT DISTINCT FROM $6::uuid
            AND (pt.to_facility_id IS NULL OR destination_facility.organization_id=$5::uuid)
          FOR UPDATE OF pt
        `, [action.transferId, stay.patient_id, stay.encounter_id, stay.facility_id, scope.organizationId, stay.admission_id]);
        if (!transfer.rowCount) throw new NotFoundError('Shared patient transfer was not found for this ICU patient and encounter.');
        const linkedTransfer = transfer.rows[0];
        if (linkedTransfer.status !== 'completed') {
          throw new ConflictError('Complete the linked shared patient transfer before closing the ICU placement.');
        }
        if (!matchesIcuTransferDestination(action.destination, {
          toFacilityId: linkedTransfer.to_facility_id,
          toDepartmentId: linkedTransfer.to_department_id,
          toLocationId: linkedTransfer.to_location_id,
          toBedId: linkedTransfer.to_bed_id,
          externalDestinationName: linkedTransfer.external_destination_name,
        })) {
          throw new ConflictError('The ICU destination must match a destination recorded on the completed shared patient transfer.');
        }
      }
      if ((action.action === 'discharge' || action.action === 'death') && action.summary) {
        const existingSummary = await client.query<{ id: string }>(`
          SELECT id FROM hms.icu_discharge_summaries WHERE icu_stay_id=$1::uuid LIMIT 1
        `, [stay.id]);
        if (existingSummary.rows[0]) throw new ConflictError('An ICU discharge summary already exists for this stay. It is immutable and cannot be duplicated.');
        const summaryId = await insertDischargeSummary(
          client,
          stay,
          actor,
          action.summary as Record<string, unknown>,
          final.at,
          action.action === 'death' ? 'deceased' : action.destination,
        );
        await writeAuditEvent(client, {
          organizationId: scope.organizationId,
          authUserId: scope.authUserId,
          action: 'icu.discharge_summary.created',
          entityType: 'icu_discharge_summaries',
          entityId: summaryId,
          patientId: stay.patient_id,
          encounterId: stay.encounter_id,
          newValues: { icuStayId: stay.id, preparedByStaffId: actor.staffId },
        });
      }
      const assignment = await client.query<{ id: string; ventilator_id: string }>(`
        SELECT va.id,va.ventilator_id FROM hms.ventilator_assignments va WHERE va.icu_stay_id=$1::uuid AND va.released_at IS NULL FOR UPDATE
      `, [stay.id]);
      for (const ventAssignment of assignment.rows) {
        if (!ventilatorIds.includes(ventAssignment.ventilator_id)) throw new ConflictError('Ventilator assignment changed while processing the request.');
        await client.query(`UPDATE hms.ventilator_assignments SET released_at=$2::timestamptz,released_by=$3::uuid WHERE id=$1::uuid`, [ventAssignment.id, final.at, actor.staffId]);
        await client.query(`UPDATE hms.ventilators SET status='available',current_icu_bed_id=NULL,updated_at=now() WHERE id=$1::uuid`, [ventAssignment.ventilator_id]);
      }
      const bedAssignment = await client.query<{ id: string }>(`SELECT id FROM hms.icu_bed_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
      if (bedAssignment.rows[0]) {
        await client.query(`UPDATE hms.icu_bed_assignments SET released_at=$2::timestamptz,released_by=$3::uuid WHERE id=$1::uuid`, [bedAssignment.rows[0].id, final.at, actor.userId]);
        await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid`, [stay.icu_bed_id]);
      }
      const destination = 'destination' in action ? action.destination : null;
      await client.query(`UPDATE hms.icu_stay_staff_assignments SET ends_at=$2::timestamptz WHERE icu_stay_id=$1::uuid AND ends_at IS NULL`, [stay.id, final.at]);
      await client.query(`UPDATE hms.icu_stays SET status=$2, discharge_datetime=$3::timestamptz, discharge_reason=$4, discharge_destination=$5, icu_bed_id=NULL, version=version+1, updated_at=now() WHERE id=$1::uuid`, [stay.id, target, final.at, final.reason, destination]);
    } else if (action.action === 'cancel') {
      const activeVentilators = await client.query<{ id: string; ventilator_id: string }>(`
        SELECT id,ventilator_id FROM hms.ventilator_assignments
        WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE
      `, [stay.id]);
      for (const active of activeVentilators.rows) {
        if (!ventilatorIds.includes(active.ventilator_id)) throw new ConflictError('Ventilator assignment changed while processing the request.');
        await client.query(`UPDATE hms.ventilator_assignments SET released_at=now(),released_by=$2::uuid WHERE id=$1::uuid`, [active.id, actor.staffId]);
        await client.query(`UPDATE hms.ventilators SET status='available',current_icu_bed_id=NULL,updated_at=now() WHERE id=$1::uuid`, [active.ventilator_id]);
      }
      const bedAssignment = await client.query<{ id: string }>(`SELECT id FROM hms.icu_bed_assignments WHERE icu_stay_id=$1::uuid AND released_at IS NULL FOR UPDATE`, [stay.id]);
      if (bedAssignment.rows[0]) {
        await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(),released_by=$2::uuid WHERE id=$1::uuid`, [bedAssignment.rows[0].id, actor.userId]);
        await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1::uuid`, [stay.icu_bed_id]);
      }
      await client.query(`UPDATE hms.icu_stay_staff_assignments SET ends_at=now() WHERE icu_stay_id=$1::uuid AND ends_at IS NULL`, [stay.id]);
      await client.query(`UPDATE hms.icu_stays SET status=$2,cancellation_reason=$3,icu_bed_id=NULL,version=version+1,updated_at=now() WHERE id=$1::uuid`, [stay.id, target, action.reason]);
    } else {
      await client.query(`UPDATE hms.icu_stays SET status=$2,version=version+1,updated_at=now() WHERE id=$1::uuid`, [stay.id, target]);
    }
    const current = await getStayInTransaction(client, scope, stay.id);
    return outcome(current, 'icu_stay', current.patient_id, current.encounter_id);
  }, `icu.stay.${action.action}`, false, auditValues);
}

async function insertDischargeSummary(client: PoolClient, stay: StayRow, actor: Actor, summary: Record<string, unknown>, at: string, destination?: string) {
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.icu_discharge_summaries
      (icu_stay_id,patient_id,summary_datetime,prepared_by,admission_summary,major_events,procedures,
       treatments,medications,clinical_course,condition_at_transfer,outstanding_issues,follow_up_plan,destination,notes)
    VALUES ($1::uuid,$2::uuid,$3::timestamptz,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
  `, [stay.id, stay.patient_id, at, actor.staffId, summary.admissionSummary ?? null, summary.majorEvents ?? null,
    summary.procedures ?? null, summary.treatments ?? null, summary.medications ?? null, summary.clinicalCourse ?? null,
    summary.conditionAtTransfer ?? null, summary.outstandingIssues ?? null, summary.followUpPlan ?? null,
     destination ?? summary.destination ?? null, summary.notes ?? null]);
  return inserted.rows[0].id;
}

const recordSchemas = {
  monitoring: createMonitoringSchema,
  assessments: createAssessmentSchema,
  fluids: createFluidSchema,
  rounds: createRoundSchema,
  'clinical-events': createClinicalEventSchema,
  handovers: createHandoverSchema,
  'discharge-summaries': createDischargeSummarySchema,
} as const;

type StayRecordType = keyof typeof recordSchemas;

const recordColumns: Record<StayRecordType, { table: string; fields: Record<string, string>; actorColumn: string }> = {
  monitoring: { table: 'icu_monitoring_records', actorColumn: 'recorded_by', fields: {
    recordedAt: 'recorded_at', heartRate: 'heart_rate', respiratoryRate: 'respiratory_rate', systolicBp: 'systolic_bp',
    diastolicBp: 'diastolic_bp', meanArterialPressure: 'mean_arterial_pressure', oxygenSaturation: 'oxygen_saturation',
    temperature: 'temperature', glucose: 'glucose', consciousnessLevel: 'consciousness_level', painScore: 'pain_score',
    oxygenSupport: 'oxygen_support', oxygenFlow: 'oxygen_flow', oxygenUnit: 'oxygen_unit', neurologicalStatus: 'neurological_status',
    respiratoryStatus: 'respiratory_status', cardiovascularStatus: 'cardiovascular_status', otherFindings: 'other_findings',
    source: 'source', supersedesId: 'supersedes_id', correctionReason: 'correction_reason',
  } },
  assessments: { table: 'icu_assessments', actorColumn: 'assessed_by', fields: {
    assessmentDatetime: 'assessment_datetime', assessmentType: 'assessment_type', airwayStatus: 'airway_status',
    breathingStatus: 'breathing_status', circulationStatus: 'circulation_status', neurologicalStatus: 'neurological_status',
    renalStatus: 'renal_status', gastrointestinalStatus: 'gastrointestinal_status', infectionStatus: 'infection_status',
    skinStatus: 'skin_status', mobilityStatus: 'mobility_status', nutritionStatus: 'nutrition_status', fluidStatus: 'fluid_status',
    assessmentSummary: 'assessment_summary', clinicalPlan: 'clinical_plan', supersedesId: 'supersedes_id', correctionReason: 'correction_reason',
  } },
  fluids: { table: 'icu_fluid_records', actorColumn: 'recorded_by', fields: {
    recordDatetime: 'record_datetime', recordType: 'record_type', category: 'category', amount: 'amount', unit: 'unit',
    sourceDescription: 'source_description', notes: 'notes', supersedesId: 'supersedes_id', correctionReason: 'correction_reason',
  } },
  rounds: { table: 'icu_rounds', actorColumn: 'lead_staff_id', fields: {
    roundDatetime: 'round_datetime', roundType: 'round_type', participants: 'participants', clinicalSummary: 'clinical_summary',
    assessment: 'assessment', plan: 'plan', pendingActions: 'pending_actions', escalationRequired: 'escalation_required', escalationNotes: 'escalation_notes',
  } },
  'clinical-events': { table: 'icu_clinical_events', actorColumn: 'staff_id', fields: {
    eventDatetime: 'event_datetime', eventType: 'event_type', severity: 'severity', description: 'description', intervention: 'intervention', outcome: 'outcome',
  } },
  handovers: { table: 'icu_handovers', actorColumn: 'from_staff_id', fields: {
    handoverDatetime: 'handover_datetime', toStaffId: 'to_staff_id', shift: 'shift', clinicalSummary: 'clinical_summary',
    currentCondition: 'current_condition', activeProblems: 'active_problems', medications: 'medications', devices: 'devices',
    pendingTasks: 'pending_tasks', risks: 'risks', escalationPlan: 'escalation_plan', notes: 'notes',
  } },
  'discharge-summaries': { table: 'icu_discharge_summaries', actorColumn: 'prepared_by', fields: {
    summaryDatetime: 'summary_datetime', admissionSummary: 'admission_summary', majorEvents: 'major_events', procedures: 'procedures',
    treatments: 'treatments', medications: 'medications', clinicalCourse: 'clinical_course', conditionAtTransfer: 'condition_at_transfer',
    outstandingIssues: 'outstanding_issues', followUpPlan: 'follow_up_plan', destination: 'destination', notes: 'notes',
  } },
};

export async function createIcuStayRecord(scope: IcuScope, stayId: string, type: string, input: unknown, key: string | undefined, allowMissingIdempotency = false) {
  if (!(type in recordSchemas)) throw new ValidationError('Unsupported ICU stay record type.');
  const recordType = type as StayRecordType;
  const parsed = recordSchemas[recordType].safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message || 'Invalid ICU clinical record.', parsed.error.flatten());
  const data = parsed.data as Record<string, unknown>;
  return mutate(scope, key, `icu.record.${recordType}.create`, { stayId, type: recordType, data }, recordColumns[recordType].table, async (client) => {
    const stay = await getStayInTransaction(client, scope, stayId, true);
    return { stay };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const record = recordColumns[recordType];
    if (recordType === 'discharge-summaries') {
      if (!['discharge_pending', 'discharged'].includes(stay.status)) {
        throw new ConflictError('An ICU discharge summary can be added only while discharge is pending or after the ICU stay is discharged.');
      }
      const existingSummary = await client.query<{ id: string }>(`
        SELECT id FROM hms.icu_discharge_summaries WHERE icu_stay_id=$1::uuid LIMIT 1
      `, [stay.id]);
      if (existingSummary.rows[0]) throw new ConflictError('An ICU discharge summary already exists for this stay. It is immutable and cannot be duplicated.');
    } else if (['transferred','discharged','deceased','cancelled'].includes(stay.status)) {
      throw new ConflictError('Clinical records cannot be added to a terminal ICU stay.');
    }
    if (recordType === 'handovers') {
      const staff = await client.query('SELECT 1 FROM hms.staff WHERE id=$1::uuid AND organization_id=$2::uuid', [data.toStaffId, scope.organizationId]);
      if (!staff.rowCount) throw new NotFoundError('Handover recipient was not found in this organization.');
    }
    if (data.supersedesId) {
      const prior = await client.query(`SELECT id${recordType === 'assessments' ? ',assessment_status' : ''} FROM hms.${record.table} WHERE id=$1::uuid AND icu_stay_id=$2::uuid FOR KEY SHARE`, [data.supersedesId, stay.id]);
      if (!prior.rows[0]) throw new NotFoundError('Correction source record was not found in this ICU stay.');
      if (recordType === 'assessments' && prior.rows[0].assessment_status !== 'finalized') throw new ConflictError('Only a finalized ICU assessment can be corrected.');
    }
    const columns = ['icu_stay_id', 'patient_id', record.actorColumn];
    const values: unknown[] = [stay.id, stay.patient_id, actor.staffId];
    for (const [keyName, column] of Object.entries(record.fields)) {
      if (!(keyName in data)) continue;
      columns.push(column);
      values.push(data[keyName] ?? null);
    }
    if (recordType === 'assessments') {
      columns.push('assessment_status'); values.push('draft');
    }
    if (recordType === 'handovers') {
      columns.push('acknowledged_at', 'acknowledged_by_staff_id'); values.push(null, null);
    }
    const placeholders = values.map((value, index) => `$${index + 1}${index < 2 ? '::uuid' : ''}`);
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.${record.table} (${columns.join(',')}) VALUES (${placeholders.join(',')}) RETURNING id
    `, values);
    return outcome(inserted.rows[0], record.table, stay.patient_id, stay.encounter_id);
  }, `icu.record.${recordType}.create`, allowMissingIdempotency);
}

export async function updateIcuAssessmentDraft(scope: IcuScope, stayId: string, assessmentId: string, input: unknown, key: string | undefined) {
  const parsed = updateAssessmentDraftSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ICU assessment update.', parsed.error.flatten());
  const data = parsed.data as Record<string, unknown>;
  return mutate(scope, key, 'icu.assessment.draft.update', { stayId, assessmentId, data }, 'icu_assessment', async (client) => {
    const stay = await getStayInTransaction(client, scope, stayId, true);
    const assessment = await client.query<{ id: string; assessment_status: string }>(`
      SELECT id, assessment_status
      FROM hms.icu_assessments
      WHERE id = $1::uuid AND icu_stay_id = $2::uuid
      FOR UPDATE
    `, [assessmentId, stay.id]);
    if (!assessment.rows[0]) throw new NotFoundError('ICU assessment was not found in this ICU stay.');
    if (assessment.rows[0].assessment_status !== 'draft') {
      throw new ConflictError('Only draft ICU assessments can be updated; finalized assessments are immutable.');
    }
    return { stay };
  }, async (client, _actor, prepared) => {
    const stay = (prepared as { stay: StayRow }).stay;
    const assignments: string[] = [];
    const values: unknown[] = [];
    for (const [field, value] of Object.entries(data)) {
      const column = recordColumns.assessments.fields[field];
      if (!column || field === 'supersedesId' || field === 'correctionReason') {
        throw new ValidationError('The ICU assessment field cannot be updated.');
      }
      values.push(value ?? null);
      assignments.push(`${column} = $${values.length}`);
    }
    values.push(assessmentId, stay.id);
    const updated = await client.query<{ id: string }>(`
      UPDATE hms.icu_assessments
      SET ${assignments.join(', ')}
      WHERE id = $${values.length - 1}::uuid
        AND icu_stay_id = $${values.length}::uuid
        AND assessment_status = 'draft'
      RETURNING id
    `, values);
    if (!updated.rows[0]) throw new ConflictError('The ICU assessment is no longer a draft.');
    return outcome(updated.rows[0], 'icu_assessment', stay.patient_id, stay.encounter_id);
  }, 'icu.assessment.draft.update', false, { icuStayId: stayId, assessmentId });
}

export async function listIcuStayRecords(scope: IcuScope, stayId: string, type: string) {
  if (!(type in recordSchemas)) throw new ValidationError('Unsupported ICU stay record type.');
  const recordType = type as StayRecordType;
  const result = await query(`
    SELECT r.* FROM hms.${recordColumns[recordType].table} r
    JOIN hms.icu_stays s ON s.id=r.icu_stay_id JOIN hms.facilities f ON f.id=s.facility_id
    WHERE s.id=$1::uuid AND f.organization_id=$2::uuid
    ORDER BY r.${recordType === 'monitoring' ? 'recorded_at' : recordType === 'assessments' ? 'assessment_datetime' : recordType === 'fluids' ? 'record_datetime' : recordType === 'rounds' ? 'round_datetime' : recordType === 'handovers' ? 'handover_datetime' : recordType === 'discharge-summaries' ? 'summary_datetime' : 'event_datetime'} DESC, r.id DESC
  `, [stayId, scope.organizationId]);
  return result.rows;
}

export async function searchIcuRecords(scope: IcuScope, type: 'monitoring' | 'assessments', filters: Record<string, string | undefined>) {
  const table = type === 'monitoring' ? 'icu_monitoring_records' : 'icu_assessments';
  const timeColumn = type === 'monitoring' ? 'recorded_at' : 'assessment_datetime';
  const result = await query(`
    SELECT r.*,s.encounter_id,s.admission_id,s.facility_id,s.icu_unit_id,s.status AS stay_status
    FROM hms.${table} r JOIN hms.icu_stays s ON s.id=r.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR s.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR r.patient_id=$3::uuid)
      AND ($4::uuid IS NULL OR s.encounter_id=$4::uuid)
      AND ($5::uuid IS NULL OR s.admission_id=$5::uuid OR s.id=$5::uuid)
    ORDER BY r.${timeColumn} DESC,r.id DESC LIMIT $6 OFFSET $7
  `, [scope.organizationId, filters.facilityId ?? null, filters.patientId ?? null, filters.encounterId ?? null,
    filters.admissionId ?? filters.icuAdmissionId ?? null, Number(filters.limit ?? 50), Number(filters.offset ?? 0)]);
  return result.rows;
}

const legacyMonitoringPrefix = 'legacy-observation-v1:';
const legacyCarePrefix = 'legacy-care-plan-v1:';

function decodeLegacyEnvelope(value: unknown, prefix: string): Record<string, unknown> | null {
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null;
  try {
    const parsed: unknown = JSON.parse(value.slice(prefix.length));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function mapLegacyCareRow(raw: Record<string, unknown>) {
  const plan = decodeLegacyEnvelope(raw.clinical_plan, legacyCarePrefix) ?? {};
  const metadataFields = [
    'icuAdmissionId','bedAssignmentId','bedId','careType','careLevel','acuityLevel','primaryDiagnosis',
    'secondaryDiagnoses','clinicalGoals','interventions','monitoringPlan','respiratorySupportPlan',
    'hemodynamicSupportPlan','nutritionPlan','mobilityPlan','infectionPreventionPlan','skinCarePlan',
    'medicationManagementPlan','familyCommunicationPlan','escalationPlan','dischargeCriteria','transferCriteria',
    'codeStatus','isolationRequired','isolationType','attendingStaffId','nursingLeadStaffId',
  ];
  const metadata = { ...((plan.metadata && typeof plan.metadata === 'object' ? plan.metadata : {}) as Record<string, unknown>) };
  for (const field of metadataFields) if (plan[field] !== undefined) metadata[field] = plan[field];
  return mapIcuCareRowToDomain({
    id: raw.id as string,
    patient_id: raw.patient_id as string,
    encounter_id: (raw.encounter_id ?? null) as string | null,
    title: String(plan.title ?? plan.careType ?? raw.assessment_type ?? 'ICU care assessment'),
    description: (plan.description ?? raw.assessment_summary ?? null) as string | null,
    status: String(plan.status ?? raw.assessment_status ?? 'draft'),
    intent: (plan.intent ?? null) as string | null,
    starts_at: (plan.startsAt ?? raw.assessment_datetime ?? null) as Date | string | null,
    ends_at: (plan.endsAt ?? null) as Date | string | null,
    author_staff_id: raw.assessed_by as string | null,
    metadata,
    created_at: raw.created_at as Date | string,
    updated_at: raw.updated_at as Date | string,
  } as Parameters<typeof mapIcuCareRowToDomain>[0]);
}

function mapLegacyMonitoringRow(raw: Record<string, unknown>) {
  const payload = decodeLegacyEnvelope(raw.other_findings, legacyMonitoringPrefix) ?? {};
  const values: Array<[string, string]> = [
    ['heartRate','Heart rate'], ['respiratoryRate','Respiratory rate'], ['systolicBp','Systolic blood pressure'],
    ['diastolicBp','Diastolic blood pressure'], ['meanArterialPressure','Mean arterial pressure'],
    ['oxygenSaturation','Oxygen saturation'], ['temperature','Temperature'], ['glucose','Blood glucose'],
  ];
  const firstVital = values.find(([field]) => raw[field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)] != null);
  const valueNumeric = payload.valueNumeric ?? (firstVital ? raw[firstVital[0].replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)] : null);
  const inferredName = firstVital?.[1] ?? (typeof raw.other_findings === 'string' ? raw.other_findings : 'ICU monitoring');
  const legacyMetadata = {
    ...((payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {}) as Record<string, unknown>),
    icu: true,
    ...(payload.admissionId !== undefined ? { admissionId: payload.admissionId } : {}),
    ...(payload.bedId !== undefined ? { bedId: payload.bedId } : {}),
    ...(payload.monitoringType !== undefined ? { monitoringType: payload.monitoringType } : {}),
    ...(payload.vitalSignType !== undefined ? { vitalSignType: payload.vitalSignType } : {}),
    ...(payload.deviceId !== undefined ? { deviceId: payload.deviceId } : {}),
    ...(payload.deviceType !== undefined ? { deviceType: payload.deviceType } : {}),
    ...(payload.monitoringFrequency !== undefined ? { monitoringFrequency: payload.monitoringFrequency } : {}),
    ...(payload.alertLevel !== undefined ? { alertLevel: payload.alertLevel } : {}),
    ...(payload.source !== undefined ? { source: payload.source } : {}),
  };
  const mapped = mapIcuMonitoringRowToDomain({
    id: raw.id as string,
    patient_id: raw.patient_id as string,
    encounter_id: (raw.encounter_id ?? null) as string | null,
    requested_service_id: (payload.requestedServiceId ?? null) as string | null,
    code_system: (payload.codeSystem ?? null) as string | null,
    code: (payload.code ?? null) as string | null,
    name: String(payload.name ?? inferredName),
    category: 'icu_monitoring',
    value_numeric: valueNumeric as string | number | null,
    value_text: (payload.valueText ?? null) as string | null,
    value_boolean: (payload.valueBoolean ?? null) as boolean | null,
    value_datetime: (payload.valueDatetime ?? null) as Date | string | null,
    unit: (payload.unit ?? null) as string | null,
    reference_range_low: (payload.referenceRangeLow ?? null) as string | number | null,
    reference_range_high: (payload.referenceRangeHigh ?? null) as string | number | null,
    interpretation: (payload.interpretation ?? null) as string | null,
    status: String(payload.status ?? 'observed'),
    observed_at: raw.recorded_at as Date | string,
    recorded_by: raw.recorded_by as string | null,
    body_site: (payload.bodySite ?? null) as string | null,
    method: (payload.method ?? null) as string | null,
    note: (payload.note ?? null) as string | null,
    metadata: legacyMetadata as IcuMonitoringMetadata,
  });
  return mapped;
}

export async function searchLegacyIcuMonitoring(scope: IcuScope, filters: SearchIcuMonitoringDto & { facilityId?: string }) {
  const payload = `CASE WHEN left(r.other_findings,${legacyMonitoringPrefix.length})='${legacyMonitoringPrefix}' THEN substring(r.other_findings from ${legacyMonitoringPrefix.length + 1})::jsonb ELSE '{}'::jsonb END`;
  const result = await query(`
    SELECT r.*,s.encounter_id,s.admission_id,s.facility_id,s.icu_unit_id,s.status AS stay_status
    FROM hms.icu_monitoring_records r JOIN hms.icu_stays s ON s.id=r.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR s.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR r.patient_id=$3::uuid) AND ($4::uuid IS NULL OR s.encounter_id=$4::uuid)
      AND ($5::uuid IS NULL OR s.admission_id=$5::uuid OR s.id=$5::uuid OR ${payload}->>'admissionId'=$5)
      AND ($6::uuid IS NULL OR ${payload}->>'bedId'=$6 OR EXISTS (SELECT 1 FROM hms.icu_bed_assignments ba WHERE ba.icu_stay_id=s.id AND ba.icu_bed_id=$6::uuid))
      AND ($7::text IS NULL OR ${payload}->>'monitoringType'=$7)
      AND ($8::text IS NULL OR ${payload}->>'vitalSignType'=$8)
      AND ($9::text IS NULL OR ${payload}->>'name' ILIKE '%'||$9||'%')
      AND ($10::text IS NULL OR ${payload}->>'code'=$10)
      AND ($11::text IS NULL OR COALESCE(${payload}->>'status','observed')=$11)
      AND ($12::text IS NULL OR ${payload}->>'alertLevel'=$12)
      AND ($13::timestamptz IS NULL OR r.recorded_at >= $13::timestamptz)
      AND ($14::timestamptz IS NULL OR r.recorded_at <= $14::timestamptz)
      AND ($15::uuid IS NULL OR r.recorded_by=$15::uuid)
    ORDER BY r.recorded_at DESC,r.id DESC LIMIT $16 OFFSET $17
  `, [scope.organizationId, filters.facilityId ?? null, filters.patientId ?? null, filters.encounterId ?? null,
    filters.admissionId ?? null, filters.bedId ?? null, filters.monitoringType ?? null, filters.vitalSignType ?? null,
    filters.name ?? null, filters.code ?? null, filters.status ?? null, filters.alertLevel ?? null,
    filters.observedFrom ?? null, filters.observedTo ?? null, filters.recordedBy ?? null, filters.limit ?? 50, filters.offset ?? 0]);
  return result.rows.map((row) => mapLegacyMonitoringRow(row as Record<string, unknown>));
}

export async function searchLegacyIcuCare(scope: IcuScope, filters: SearchIcuCareDto & { facilityId?: string }) {
  const payload = `CASE WHEN left(a.clinical_plan,${legacyCarePrefix.length})='${legacyCarePrefix}' THEN substring(a.clinical_plan from ${legacyCarePrefix.length + 1})::jsonb ELSE '{}'::jsonb END`;
  const result = await query(`
    SELECT a.*,s.encounter_id,s.admission_id,s.facility_id,s.icu_unit_id,s.status AS stay_status,
      s.acuity_level AS stay_acuity_level
    FROM hms.icu_assessments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR s.facility_id=$2::uuid)
      AND ($3::uuid IS NULL OR a.patient_id=$3::uuid) AND ($4::uuid IS NULL OR s.encounter_id=$4::uuid)
      AND ($5::uuid IS NULL OR s.admission_id=$5::uuid OR s.id=$5::uuid)
      AND ($6::uuid IS NULL OR ${payload}->>'bedAssignmentId'=$6::text OR EXISTS (SELECT 1 FROM hms.icu_bed_assignments ba WHERE ba.icu_stay_id=s.id AND ba.id=$6::uuid))
      AND ($7::text IS NULL OR COALESCE(${payload}->>'status',a.assessment_status)=$7)
      AND ($8::text IS NULL OR ${payload}->>'careType'=$8)
      AND ($9::text IS NULL OR ${payload}->>'careLevel'=$9)
      AND ($10::text IS NULL OR COALESCE(${payload}->>'acuityLevel',s.acuity_level)=$10)
      AND ($11::uuid IS NULL OR ${payload}->>'attendingStaffId'=$11::text)
      AND ($12::uuid IS NULL OR ${payload}->>'nursingLeadStaffId'=$12::text)
    ORDER BY a.assessment_datetime DESC,a.id DESC LIMIT $13 OFFSET $14
  `, [scope.organizationId, filters.facilityId ?? null, filters.patientId ?? null, filters.encounterId ?? null,
    filters.icuAdmissionId ?? null, filters.bedAssignmentId ?? null, filters.status ?? null, filters.careType ?? null,
    filters.careLevel ?? null, filters.acuityLevel ?? null, filters.attendingStaffId ?? null, filters.nursingLeadStaffId ?? null,
    filters.limit ?? 50, filters.offset ?? 0]);
  return result.rows.map((row) => mapLegacyCareRow(row as Record<string, unknown>));
}

export async function getIcuRecord(scope: IcuScope, type: 'monitoring' | 'assessments', recordId: string) {
  const table = type === 'monitoring' ? 'icu_monitoring_records' : 'icu_assessments';
  const result = await query(`
    SELECT r.*,s.encounter_id,s.admission_id,s.facility_id,s.icu_unit_id,s.status AS stay_status
    FROM hms.${table} r JOIN hms.icu_stays s ON s.id=r.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE r.id=$1::uuid AND f.organization_id=$2::uuid
  `, [recordId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU clinical record was not found in this organization.');
  return type === 'monitoring'
    ? mapLegacyMonitoringRow(result.rows[0] as Record<string, unknown>)
    : mapLegacyCareRow(result.rows[0] as Record<string, unknown>);
}

export async function findIcuStayForAdmission(scope: IcuScope, admissionId: string) {
  const result = await query<{ id: string; patient_id: string; encounter_id: string }>(`
    SELECT s.id,s.patient_id,s.encounter_id FROM hms.icu_stays s
    JOIN hms.facilities f ON f.id=s.facility_id
    WHERE (s.admission_id=$1::uuid OR s.id=$1::uuid) AND f.organization_id=$2::uuid
    ORDER BY (s.admission_id=$1::uuid) DESC LIMIT 1
  `, [admissionId, scope.organizationId]);
  if (!result.rows[0]) throw new NotFoundError('ICU stay was not found for this admission.');
  return result.rows[0];
}

export async function createLegacyMonitoringRecord(scope: IcuScope, input: Record<string, unknown>, key: string) {
  const request = { ...input };
  delete request.recordedBy;
  const result = await mutate(scope, key || undefined, 'icu.legacy.monitoring.create', request, 'icu_monitoring_record', async (client) => {
    const reference = typeof input.icuStayId === 'string' ? input.icuStayId
      : typeof input.admissionId === 'string' ? input.admissionId : undefined;
    if (!reference) throw new ValidationError('icuStayId or an ICU admissionId is required.');
    const found = await client.query<{ id: string }>(`
      SELECT s.id FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
      WHERE (s.id=$1::uuid OR s.admission_id=$1::uuid) AND f.organization_id=$2::uuid
      ORDER BY (s.id=$1::uuid) DESC LIMIT 1
    `, [reference, scope.organizationId]);
    if (!found.rows[0]) throw new NotFoundError('ICU stay was not found for this monitoring record.');
    return { stay: await getStayInTransaction(client, scope, found.rows[0].id, true) };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    if (input.patientId !== stay.patient_id || (input.encounterId && input.encounterId !== stay.encounter_id)) {
      throw new ValidationError('The monitoring patient and encounter must match the selected ICU stay.');
    }
    const parsed = createMonitoringSchema.safeParse(buildLegacyMonitoringData({ ...input, icuStayId: stay.id }));
    if (!parsed.success) throw new ValidationError('Invalid ICU monitoring data.', parsed.error.flatten());
    const data = parsed.data as Record<string, unknown>;
    const definition = recordColumns.monitoring;
    const columns = ['icu_stay_id','patient_id',definition.actorColumn];
    const values: unknown[] = [stay.id,stay.patient_id,actor.staffId];
    for (const [field, column] of Object.entries(definition.fields)) {
      if (!(field in data)) continue;
      columns.push(column);
      values.push(data[field] ?? null);
    }
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.icu_monitoring_records (${columns.join(',')}) VALUES (${values.map((_, index) => `$${index + 1}${index < 2 ? '::uuid' : ''}`).join(',')}) RETURNING id`, values);
    return outcome(inserted.rows[0], 'icu_monitoring_record', stay.patient_id, stay.encounter_id);
  }, 'icu.legacy.monitoring.create', true);
  return getIcuRecord(scope, 'monitoring', result.id);
}

function buildLegacyMonitoringData(input: Record<string, unknown>) {
  const sourceValue = input.valueType === 'numeric' ? input.valueNumeric
    : input.valueType === 'text' ? input.valueText
      : input.valueType === 'boolean' ? input.valueBoolean : input.valueDatetime;
  const measure = String(input.vitalSignType ?? input.monitoringType ?? input.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const vitalFields: Record<string, string> = {
    'heart rate': 'heartRate', pulse: 'heartRate', 'respiratory rate': 'respiratoryRate',
    'respiratory rate rr': 'respiratoryRate', 'systolic blood pressure': 'systolicBp', 'systolic bp': 'systolicBp',
    'diastolic blood pressure': 'diastolicBp', 'diastolic bp': 'diastolicBp',
    'mean arterial pressure': 'meanArterialPressure', map: 'meanArterialPressure',
    'oxygen saturation': 'oxygenSaturation', spo2: 'oxygenSaturation', temperature: 'temperature',
    'blood glucose': 'glucose', glucose: 'glucose',
  };
  const mapped: Record<string, unknown> = {
    recordedAt: input.observedAt,
    source: ['manual', 'device', 'import'].includes(String(input.source)) ? input.source : 'manual',
    supersedesId: input.supersedesId,
    correctionReason: input.correctionReason,
  };
  const field = vitalFields[measure];
  if (field && typeof sourceValue === 'number') mapped[field] = sourceValue;
  const legacyPayload = { ...input };
  delete legacyPayload.recordedBy;
  delete legacyPayload.id;
  delete legacyPayload.category;
  const encoded = legacyMonitoringPrefix + JSON.stringify(legacyPayload);
  if (encoded.length > 5000) throw new ValidationError('Legacy monitoring fields exceed the ICU record compatibility limit.');
  mapped.otherFindings = encoded;
  return mapped;
}

export async function updateLegacyMonitoringRecord(scope: IcuScope, id: string, input: Record<string, unknown>, key: string) {
  const result = await mutate(scope, key || undefined, 'icu.legacy.monitoring.update', { id, input }, 'icu_monitoring_records', async (client) => {
    const reference = await client.query<{ icu_stay_id: string }>(`
      SELECT r.icu_stay_id FROM hms.icu_monitoring_records r JOIN hms.icu_stays s ON s.id=r.icu_stay_id
      JOIN hms.facilities f ON f.id=s.facility_id WHERE r.id=$1::uuid AND f.organization_id=$2::uuid
    `, [id, scope.organizationId]);
    if (!reference.rows[0]) throw new NotFoundError('ICU monitoring record was not found in this organization.');
    const stay = await getStayInTransaction(client, scope, reference.rows[0].icu_stay_id, true);
    const record = await client.query<Record<string, unknown>>(`SELECT * FROM hms.icu_monitoring_records WHERE id=$1::uuid AND icu_stay_id=$2::uuid FOR KEY SHARE`, [id, stay.id]);
    if (!record.rows[0]) throw new NotFoundError('ICU monitoring record was not found in this stay.');
    return { stay, record: record.rows[0] };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const prior = mapLegacyMonitoringRow(prepared.record as Record<string, unknown>);
    if ((input.patientId && input.patientId !== stay.patient_id) || (input.encounterId && input.encounterId !== stay.encounter_id)) {
      throw new ValidationError('The monitoring patient and encounter cannot be changed.');
    }
    const merged = {
      ...prior,
      ...input,
      patientId: stay.patient_id,
      encounterId: stay.encounter_id,
      icuStayId: stay.id,
      observedAt: input.observedAt ?? prior.observedAt,
      supersedesId: id,
      correctionReason: input.correctionReason ?? 'Legacy ICU monitoring PATCH correction',
    } as Record<string, unknown>;
    const parsed = createMonitoringSchema.safeParse(buildLegacyMonitoringData(merged));
    if (!parsed.success) throw new ValidationError('Invalid ICU monitoring correction.', parsed.error.flatten());
    const data = parsed.data as Record<string, unknown>;
    const definition = recordColumns.monitoring;
    const columns = ['icu_stay_id','patient_id',definition.actorColumn];
    const values: unknown[] = [stay.id,stay.patient_id,actor.staffId];
    for (const [field, column] of Object.entries(definition.fields)) {
      if (!(field in data)) continue;
      columns.push(column);
      values.push(data[field] ?? null);
    }
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.icu_monitoring_records (${columns.join(',')}) VALUES (${values.map((_, index) => `$${index + 1}${index < 2 ? '::uuid' : ''}`).join(',')}) RETURNING id`, values);
    return outcome(inserted.rows[0], 'icu_monitoring_record', stay.patient_id, stay.encounter_id);
  }, 'icu.legacy.monitoring.update', true);
  return getIcuRecord(scope, 'monitoring', result.id);
}

export async function createLegacyAssessment(scope: IcuScope, input: Record<string, unknown>, key: string) {
  const result = await mutate(scope, key || undefined, 'icu.legacy.care.create', input, 'icu_assessment', async (client) => {
    const reference = typeof input.icuStayId === 'string' ? input.icuStayId
      : typeof input.icuAdmissionId === 'string' ? input.icuAdmissionId : undefined;
    if (!reference) throw new ValidationError('icuStayId or icuAdmissionId is required.');
    const found = await client.query<{ id: string }>(`
      SELECT s.id FROM hms.icu_stays s JOIN hms.facilities f ON f.id=s.facility_id
      WHERE (s.id=$1::uuid OR s.admission_id=$1::uuid) AND f.organization_id=$2::uuid
      ORDER BY (s.id=$1::uuid) DESC LIMIT 1
    `, [reference, scope.organizationId]);
    if (!found.rows[0]) throw new NotFoundError('ICU stay was not found for this care assessment.');
    return { stay: await getStayInTransaction(client, scope, found.rows[0].id, true) };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    if (input.patientId !== stay.patient_id || (input.encounterId && input.encounterId !== stay.encounter_id)) {
      throw new ValidationError('The care patient and encounter must match the selected ICU stay.');
    }
    const parsed = createIcuCareSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError('Invalid ICU care assessment data.', parsed.error.flatten());
    const plan: Record<string, unknown> = { ...input };
    delete plan.authorStaffId;
    delete plan.assessedBy;
    delete plan.assessedByStaffId;
    const summary = [input.title, input.description].filter((part) => typeof part === 'string' && part.trim()).join('\n').slice(0, 10000);
    const encodedPlan = legacyCarePrefix + JSON.stringify(plan);
    if (encodedPlan.length > 10000) throw new ValidationError('Legacy ICU care fields exceed the assessment compatibility limit.');
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.icu_assessments
        (icu_stay_id,patient_id,assessed_by,assessment_datetime,assessment_type,assessment_summary,clinical_plan,assessment_status)
      VALUES ($1::uuid,$2::uuid,$3::uuid,$4::timestamptz,$5,$6,$7,'draft') RETURNING id
    `, [stay.id,stay.patient_id,actor.staffId,input.startsAt ?? new Date().toISOString(),input.careType ?? 'care-plan',summary || null,encodedPlan]);
    return outcome(inserted.rows[0], 'icu_assessment', stay.patient_id, stay.encounter_id);
  }, 'icu.legacy.care.create', true);
  return getIcuRecord(scope, 'assessments', result.id);
}

export async function updateLegacyAssessment(scope: IcuScope, id: string, input: Record<string, unknown>, key: string) {
  const result = await mutate(scope, key || undefined, 'icu.legacy.care.update', { id, input }, 'icu_assessment', async (client) => {
    const reference = await client.query<{ icu_stay_id: string }>(`
      SELECT a.icu_stay_id FROM hms.icu_assessments a JOIN hms.icu_stays s ON s.id=a.icu_stay_id
      JOIN hms.facilities f ON f.id=s.facility_id WHERE a.id=$1::uuid AND f.organization_id=$2::uuid
    `, [id, scope.organizationId]);
    if (!reference.rows[0]) throw new NotFoundError('ICU care assessment was not found in this organization.');
    const stay = await getStayInTransaction(client, scope, reference.rows[0].icu_stay_id, true);
    const assessment = await client.query<Record<string, unknown>>(`SELECT * FROM hms.icu_assessments WHERE id=$1::uuid AND icu_stay_id=$2::uuid FOR UPDATE`, [id, stay.id]);
    if (!assessment.rows[0]) throw new NotFoundError('ICU care assessment was not found in this stay.');
    return { stay, assessment: assessment.rows[0] };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const assessment = prepared.assessment as Record<string, unknown>;
    if ((input.patientId && input.patientId !== stay.patient_id) || (input.encounterId && input.encounterId !== stay.encounter_id)) {
      throw new ValidationError('The care-plan patient and encounter cannot be changed.');
    }
    const prior: Record<string, unknown> = decodeLegacyEnvelope(assessment.clinical_plan, legacyCarePrefix)
      ?? { ...mapLegacyCareRow(assessment as Record<string, unknown>) as unknown as Record<string, unknown> };
    const plan: Record<string, unknown> = { ...prior, ...input, patientId: stay.patient_id, encounterId: stay.encounter_id };
    delete plan.authorStaffId;
    delete plan.assessedBy;
    delete plan.assessedByStaffId;
    const encodedPlan = legacyCarePrefix + JSON.stringify(plan);
    if (encodedPlan.length > 10000) throw new ValidationError('Legacy ICU care fields exceed the assessment compatibility limit.');
    const summary = [plan.title, plan.description].filter((part) => typeof part === 'string' && part.trim()).join('\n').slice(0, 10000);
    const assessmentType = 'care-plan';
    const assessedAt = String(plan.startsAt ?? assessment.assessment_datetime ?? new Date().toISOString());
    if (assessment.assessment_status === 'draft') {
      const updated = await client.query<{ id: string }>(`
        UPDATE hms.icu_assessments
        SET assessment_datetime=$3::timestamptz,assessment_type=$4,assessment_summary=$5,clinical_plan=$6
        WHERE id=$1::uuid AND icu_stay_id=$2::uuid AND assessment_status='draft' RETURNING id
      `, [id, stay.id, assessedAt, assessmentType, summary || null, encodedPlan]);
      if (!updated.rows[0]) throw new ConflictError('The ICU assessment is no longer a draft.');
      return outcome(updated.rows[0], 'icu_assessment', stay.patient_id, stay.encounter_id);
    }
    const correctionReason = typeof input.correctionReason === 'string' && input.correctionReason.trim()
      ? input.correctionReason
      : 'Legacy ICU care PATCH correction';
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.icu_assessments
        (icu_stay_id,patient_id,assessed_by,assessment_datetime,assessment_type,assessment_summary,clinical_plan,
         assessment_status,supersedes_id,correction_reason)
      VALUES ($1::uuid,$2::uuid,$3::uuid,$4::timestamptz,$5,$6,$7,'draft',$8::uuid,$9) RETURNING id
    `, [stay.id, stay.patient_id, actor.staffId, assessedAt, assessmentType, summary || null, encodedPlan, id, correctionReason]);
    return outcome(inserted.rows[0], 'icu_assessment', stay.patient_id, stay.encounter_id);
  }, 'icu.legacy.care.update', true);
  return getIcuRecord(scope, 'assessments', result.id);
}

export async function finalizeIcuAssessment(scope: IcuScope, stayId: string, assessmentId: string, key: string) {
  return mutate(scope, key, 'icu.assessment.finalize', { stayId, assessmentId }, 'icu_assessment', async (client) => {
    const stay = await getStayInTransaction(client, scope, stayId, true);
    return { stay };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const result = await client.query<{ id: string }>(`
      UPDATE hms.icu_assessments SET assessment_status='finalized',finalized_at=now(),finalized_by=$3::uuid
      WHERE id=$1::uuid AND icu_stay_id=$2::uuid AND assessment_status='draft' RETURNING id
    `, [assessmentId, stay.id, actor.staffId]);
    if (!result.rows[0]) throw new ConflictError('Draft assessment was not found; finalized assessments are immutable.');
    return outcome(result.rows[0], 'icu_assessment', stay.patient_id, stay.encounter_id);
  });
}

export async function acknowledgeIcuHandover(scope: IcuScope, stayId: string, handoverId: string, key: string) {
  return mutate(scope, key, 'icu.handover.acknowledge', { stayId, handoverId }, 'icu_handover', async (client) => {
    const stay = await getStayInTransaction(client, scope, stayId, true);
    return { stay };
  }, async (client, actor, prepared) => {
    const stay = prepared.stay as StayRow;
    const acknowledged = await client.query<{ id: string }>(`
      UPDATE hms.icu_handovers SET acknowledged_at=now(),acknowledged_by_staff_id=$3::uuid
      WHERE id=$1::uuid AND icu_stay_id=$2::uuid AND acknowledged_at IS NULL RETURNING id
    `, [handoverId, stay.id, actor.staffId]);
    if (!acknowledged.rows[0]) throw new ConflictError('Handover was not found or has already been acknowledged.');
    return outcome(acknowledged.rows[0], 'icu_handover', stay.patient_id, stay.encounter_id);
  });
}

export async function searchVentilators(scope: IcuScope, facilityId?: string) {
  const result = await query(`
    SELECT v.* FROM hms.ventilators v JOIN hms.facilities f ON f.id=v.facility_id
    WHERE f.organization_id=$1::uuid AND ($2::uuid IS NULL OR v.facility_id=$2::uuid)
    ORDER BY v.equipment_code, v.id
  `, [scope.organizationId, facilityId ?? null]);
  return result.rows;
}

export async function listIcuStayVentilatorAssignments(scope: IcuScope, stayId: string) {
  const result = await query(`
    SELECT va.id,va.icu_stay_id,va.patient_id,va.ventilator_id,va.assigned_at,va.released_at,
      va.assigned_by,va.released_by,va.reason,va.notes,
      v.facility_id,v.asset_id,v.equipment_code,v.manufacturer,v.model,v.serial_number,
      v.ventilator_type,v.status AS ventilator_status,v.current_icu_bed_id,
      a.asset_number,a.name AS asset_name,a.status AS asset_status
    FROM hms.ventilator_assignments va
    JOIN hms.ventilators v ON v.id=va.ventilator_id
    JOIN hms.icu_stays s ON s.id=va.icu_stay_id
    JOIN hms.facilities f ON f.id=s.facility_id
    LEFT JOIN hms.assets a ON a.id=v.asset_id AND a.facility_id=v.facility_id
    WHERE va.icu_stay_id=$1::uuid AND f.organization_id=$2::uuid
    ORDER BY va.assigned_at DESC,va.id DESC
  `, [stayId, scope.organizationId]);
  return result.rows;
}

export async function createVentilator(scope: IcuScope, input: unknown, key: string) {
  const parsed = createVentilatorSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ventilator data.', parsed.error.flatten());
  const data = parsed.data;
  return mutate(scope, key, 'icu.ventilator.create', data, 'ventilator', async (client) => {
    await ensureFacility(client, data.facilityId, scope.organizationId);
    if (data.assetId) {
      const asset = await client.query('SELECT 1 FROM hms.assets WHERE id=$1::uuid AND facility_id=$2::uuid', [data.assetId, data.facilityId]);
      if (!asset.rowCount) throw new NotFoundError('Asset was not found in this facility.');
    }
    return {};
  }, async (client) => {
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.ventilators (facility_id,asset_id,equipment_code,manufacturer,model,serial_number,ventilator_type,status,notes)
      VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,'available',$8) RETURNING id
    `, [data.facilityId, data.assetId ?? null, data.equipmentCode ?? null, data.manufacturer ?? null, data.model ?? null, data.serialNumber ?? null, data.ventilatorType ?? null, data.notes ?? null]);
    return outcome(inserted.rows[0], 'ventilator');
  });
}

export async function createVentilatorRecord(scope: IcuScope, type: 'settings' | 'events', input: unknown, key: string) {
  const schema = type === 'settings' ? createVentilatorSettingSchema : createVentilatorEventSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid ventilator clinical record.', parsed.error.flatten());
  const data = parsed.data as Record<string, unknown>;
  const table = type === 'settings' ? 'ventilator_settings' : 'ventilator_events';
  return mutate(scope, key, `icu.ventilator.${type}.create`, data, table, async (client) => {
    const reference = await client.query<{ icu_stay_id: string }>(`
      SELECT va.icu_stay_id FROM hms.ventilator_assignments va JOIN hms.icu_stays s ON s.id=va.icu_stay_id
      JOIN hms.facilities f ON f.id=s.facility_id
      WHERE va.id=$1::uuid AND f.organization_id=$2::uuid
    `, [data.ventilatorAssignmentId, scope.organizationId]);
    if (!reference.rows[0]) throw new NotFoundError('Open ventilator assignment was not found in this organization.');
    const stay = await getStayInTransaction(client, scope, reference.rows[0].icu_stay_id, true);
    await lockStayAndBeds(client, scope, stay.id, []);
    const assignmentReference = await client.query<{ ventilator_id: string }>(`SELECT ventilator_id FROM hms.ventilator_assignments WHERE id=$1::uuid AND icu_stay_id=$2::uuid`, [data.ventilatorAssignmentId, stay.id]);
    if (!assignmentReference.rows[0]) throw new NotFoundError('Ventilator assignment was not found for this stay.');
    await lockStayVentilators(client, stay, [assignmentReference.rows[0].ventilator_id]);
    const assignment = await client.query<{ id: string; icu_stay_id: string; patient_id: string; released_at: Date | string | null }>(`SELECT id,icu_stay_id,patient_id,released_at FROM hms.ventilator_assignments WHERE id=$1::uuid FOR UPDATE`, [data.ventilatorAssignmentId]);
    if (!assignment.rows[0]) throw new NotFoundError('Ventilator assignment was not found.');
    return { assignment: assignment.rows[0], stayStatus: stay.status };
  }, async (client, actor, prepared) => {
    const assignment = prepared.assignment as { id: string; icu_stay_id: string; patient_id: string; released_at: Date | string | null };
    if (assignment.released_at || !['admitted','active','discharge_pending'].includes(String(prepared.stayStatus))) throw new ConflictError('Ventilator records require an open assignment on a non-terminal admitted ICU stay.');
    if (data.supersedesId) {
      const prior = await client.query(`SELECT id FROM hms.${table} WHERE id=$1::uuid AND ventilator_assignment_id=$2::uuid FOR KEY SHARE`, [data.supersedesId, assignment.id]);
      if (!prior.rowCount) throw new NotFoundError('Correction source was not found in this ventilator assignment.');
    }
    const settingMap: Record<string, string> = {
      recordedAt: 'recorded_at', mode: 'mode', fio2: 'fio2', peep: 'peep', pressureSupport: 'pressure_support',
      tidalVolume: 'tidal_volume', respiratoryRate: 'respiratory_rate', inspiratoryPressure: 'inspiratory_pressure',
      inspiratoryTime: 'inspiratory_time', flowRate: 'flow_rate', targetSaturation: 'target_saturation',
      actualSaturation: 'actual_saturation', otherSettings: 'other_settings', clinicalReason: 'clinical_reason', notes: 'notes',
      supersedesId: 'supersedes_id', correctionReason: 'correction_reason',
    };
    const eventMap: Record<string, string> = {
      eventDatetime: 'event_datetime', eventType: 'event_type', severity: 'severity', description: 'description',
      actionTaken: 'action_taken', resolvedAt: 'resolved_at', supersedesId: 'supersedes_id', correctionReason: 'correction_reason',
    };
    const fieldMap = type === 'settings' ? settingMap : eventMap;
    const columns = ['ventilator_assignment_id', type === 'settings' ? 'recorded_by' : 'staff_id'];
    const values: unknown[] = [assignment.id, actor.staffId];
    for (const [field, column] of Object.entries(fieldMap)) {
      if (!(field in data)) continue;
      columns.push(column);
      values.push(data[field] ?? null);
    }
    const inserted = await client.query<{ id: string }>(`INSERT INTO hms.${table} (${columns.join(',')}) VALUES (${values.map((_, index) => `$${index + 1}${index === 0 ? '::uuid' : ''}`).join(',')}) RETURNING id`, values);
    return outcome(inserted.rows[0], table, assignment.patient_id);
  });
}

export async function listVentilatorRecords(scope: IcuScope, assignmentId: string, type: 'settings' | 'events') {
  const table = type === 'settings' ? 'ventilator_settings' : 'ventilator_events';
  const timeColumn = type === 'settings' ? 'recorded_at' : 'event_datetime';
  const result = await query(`
    SELECT r.* FROM hms.${table} r JOIN hms.ventilator_assignments va ON va.id=r.ventilator_assignment_id
    JOIN hms.icu_stays s ON s.id=va.icu_stay_id JOIN hms.facilities f ON f.id=s.facility_id
    WHERE va.id=$1::uuid AND f.organization_id=$2::uuid ORDER BY r.${timeColumn} DESC,r.id DESC
  `, [assignmentId, scope.organizationId]);
  return result.rows;
}
