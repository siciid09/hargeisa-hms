import { realTextProblem } from '@/lib/real-text';
import { isValidLocalPhone, localPhoneDigits } from '@/lib/somaliland';
import { nextOrganizationNumber } from '@/lib/org-number';
import type { PoolClient, QueryResultRow } from 'pg';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { canTransitionVehicleStatus, hashRequest, isExpectedVersion, isUuid, isVehicleStatus, parsePage, transitionTrip, validateIdempotencyKey } from './ambulance.rules.mjs';
import { patientSearchSql } from '@/lib/search-sql';
import { wordsMatchSql } from '@/lib/search-sql';

type DbRow = QueryResultRow & Record<string, unknown>;
type Actor = { appUserId: string; staffId: string };
type Scope = { organizationId: string; authUserId: string };
type MutationResult = { id: string; resourceType: string; status?: string; relatedId?: string; version?: number; previousVersion?: number };
type Page<T> = { data: T[]; meta: { total: number; page: number; limit: number; totalPages: number } };

const uuid = (value: unknown, name: string, optional = false): string | null => {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new ValidationError(`${name} is required.`);
  }
  if (!isUuid(value)) throw new ValidationError(`${name} must be a valid UUID.`);
  return value as string;
};

const text = (value: unknown, name: string, max: number, optional = false): string | null => {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new ValidationError(`${name} is required.`);
  }
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
    throw new ValidationError(`${name} must contain 1 to ${max} characters.`);
  }
  return value.trim();
};

const nullableText = (value: unknown, name: string, max: number): string | null => text(value, name, max, true);

function expectedVersion(value: unknown, name = 'expectedVersion') {
  if (!isExpectedVersion(value)) throw new ValidationError(`${name} must be a positive integer.`);
  return value as number;
}

function assertVersion(actual: unknown, expected: number, resource: string) {
  if (Number(actual) !== expected) throw new ConflictError(`${resource} version is stale. Reload the record and retry.`);
}

// Research-baseline assumption: the existing escort rule remains two active crew.
// Deployments may opt into role qualification with exact comma-separated crew roles.
function configuredEscortRoles() {
  return (process.env.AMBULANCE_QUALIFIED_ESCORT_ROLES ?? '').split(',').map((role) => role.trim().toLocaleLowerCase()).filter(Boolean);
}

// Research-baseline assumption: receiver acknowledgment is recorded but optional by default.
// Set this flag to require an acknowledged ambulance handover before trip completion.
function requiresReceiverAcknowledgement() {
  return process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION === 'true';
}

const bool = (value: unknown, name: string, fallback?: boolean): boolean => {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'boolean') throw new ValidationError(`${name} must be true or false.`);
  return value;
};

const integer = (value: unknown, name: string, min: number, max: number, optional = false): number | null => {
  if ((value === undefined || value === null) && optional) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
};

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ValidationError('A JSON object is required.');
  return value as Record<string, unknown>;
}

function parseLimitOffset(params: URLSearchParams) {
  const limit = parsePage(params.get('limit') ?? undefined, 25, 100);
  const offset = parsePage(params.get('offset') ?? undefined, 0, 1_000_000);
  if (params.has('limit') && (!/^\d+$/.test(params.get('limit') ?? '') || limit < 1)) throw new ValidationError('limit must be an integer from 1 to 100.');
  if (params.has('offset') && !/^\d+$/.test(params.get('offset') ?? '')) throw new ValidationError('offset must be a non-negative integer.');
  return { limit, offset, page: Math.floor(offset / Math.max(limit, 1)) + 1 };
}

async function resolveActor(client: PoolClient, scope: Scope): Promise<Actor> {
  const result = await client.query<{ app_user_id: string; staff_id: string }>(`
    SELECT u.id AS app_user_id, s.id AS staff_id
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2::uuid
    WHERE u.auth_user_id=$1::uuid AND u.status='active'
      AND s.employment_status='active' AND (s.termination_date IS NULL OR s.termination_date > current_date)
    ORDER BY s.updated_at DESC, s.id
    LIMIT 2
  `, [scope.authUserId, scope.organizationId]);
  if (result.rows.length !== 1) throw new NotFoundError('An active staff identity for the authenticated user was not found in this organization.');
  return { appUserId: result.rows[0].app_user_id, staffId: result.rows[0].staff_id };
}

async function beginAction(
  client: PoolClient,
  scope: Scope,
  actor: Actor,
  facilityId: string,
  operation: string,
  key: string,
  input: unknown,
): Promise<{ id: string; replay: MutationResult | null }> {
  if (!validateIdempotencyKey(key)) throw new ValidationError('A valid Idempotency-Key header is required (8 to 200 characters).');
  const requestHash = hashRequest(input);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${scope.organizationId}:${actor.appUserId}:${operation}:${key}`]);
  const existing = await client.query<{ id: string; request_hash: string; status: string; outcome: MutationResult }>(`
    SELECT id,request_hash,status,outcome FROM hms.ambulance_action_requests
    WHERE organization_id=$1::uuid AND actor_user_id=$2::uuid AND operation=$3 AND idempotency_key=$4
    FOR UPDATE
  `, [scope.organizationId, actor.appUserId, operation, key]);
  const prior = existing.rows[0];
  if (prior) {
    if (prior.request_hash.trim() !== requestHash) throw new ConflictError('This Idempotency-Key was already used for a different Ambulance request.');
    if (prior.status !== 'completed') throw new ConflictError('The matching Ambulance request is still pending. Retry with the same key.');
    return { id: prior.id, replay: prior.outcome };
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.ambulance_action_requests
      (organization_id,facility_id,actor_user_id,operation,idempotency_key,request_hash)
    VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) RETURNING id
  `, [scope.organizationId, facilityId, actor.appUserId, operation, key, requestHash]);
  return { id: inserted.rows[0].id, replay: null };
}

async function completeAction(client: PoolClient, actionId: string, result: MutationResult) {
  await client.query(`
    UPDATE hms.ambulance_action_requests
    SET status='completed',outcome=$2::jsonb,resource_type=$3,resource_id=$4::uuid,completed_at=now()
    WHERE id=$1::uuid AND status='pending'
  `, [actionId, JSON.stringify(result), result.resourceType, result.id]);
}

async function mutate(
  scope: Scope,
  facilityId: string,
  key: string,
  operation: string,
  input: unknown,
  entityType: string,
  change: (client: PoolClient, actor: Actor) => Promise<MutationResult>,
) {
  try {
    return await transaction(async (client) => {
      const actor = await resolveActor(client, scope);
      const action = await beginAction(client, scope, actor, facilityId, operation, key, input);
      if (action.replay) return action.replay;
      const result = await change(client, actor);
      await writeAuditEvent(client, {
        organizationId: scope.organizationId,
        authUserId: scope.authUserId,
        action: operation,
        entityType: result.resourceType || entityType,
        entityId: result.id,
        requestId: action.id,
        oldValues: result.previousVersion === undefined ? undefined : { version: result.previousVersion },
        newValues: { status: result.status, relatedId: result.relatedId ?? null, version: result.version ?? null },
      });
      await completeAction(client, action.id, result);
      return result;
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') throw new ConflictError('The requested ambulance record conflicts with an existing record.');
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23503') throw new ValidationError('A referenced ambulance, staff, patient, or facility record is not valid in the selected organization.');
    throw error;
  }
}

async function assertFacility(client: PoolClient, organizationId: string, facilityId: string) {
  const result = await client.query('SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid', [facilityId, organizationId]);
  if (!result.rowCount) throw new NotFoundError('The requested facility was not found in this organization.');
}

async function releaseVehicleAfterDispatch(client: PoolClient, ambulanceId: string, facilityId: string, dispatchId: string) {
  const failedCheck = await client.query(`
    SELECT c.passed FROM hms.ambulance_checks c
    JOIN hms.ambulance_dispatches d ON d.ambulance_id=c.ambulance_id
    WHERE c.ambulance_id=$1::uuid AND d.id=$2::uuid
      AND c.check_datetime>=d.created_at
    ORDER BY c.check_datetime DESC,c.id DESC LIMIT 1
  `, [ambulanceId, dispatchId]);
  const status = failedCheck.rows[0]?.passed === false ? 'maintenance' : 'available';
  await client.query(`
    UPDATE hms.ambulances SET status=$3,version=version+1,updated_at=now()
    WHERE id=$1::uuid AND facility_id=$2::uuid AND status='dispatched' AND is_active=true
  `, [ambulanceId, facilityId, status]);
}

async function validatePatientTransferLink(
  client: PoolClient,
  scope: Scope,
  facilityId: string,
  transferId: string,
  patientId: string | null,
  encounterId: string | null,
  destinationFacilityId: string | null,
) {
  const result = await client.query<DbRow>(`
    SELECT pt.id,pt.patient_id,pt.encounter_id,pt.status,
      COALESCE(pt.to_facility_id,pt.facility_id) AS destination_facility_id,
      pt.to_location_id,pt.to_department_id,pt.external_destination_name,
      loc.name AS destination_location_name,dept.name AS destination_department_name,dest.name AS destination_facility_name
    FROM hms.patient_transfers pt
    JOIN hms.facilities source ON source.id=pt.facility_id
    LEFT JOIN hms.locations loc ON loc.id=pt.to_location_id
    LEFT JOIN hms.departments dept ON dept.id=pt.to_department_id
    LEFT JOIN hms.facilities dest ON dest.id=COALESCE(pt.to_facility_id,pt.facility_id)
    WHERE pt.id=$1::uuid AND pt.facility_id=$2::uuid AND source.organization_id=$3::uuid
    FOR SHARE OF pt
  `, [transferId, facilityId, scope.organizationId]);
  const transfer = result.rows[0];
  if (!transfer) throw new ValidationError('patientTransferId must identify a shared patient transfer in this organization and facility.');
  if ((patientId && patientId !== transfer.patient_id) || (encounterId && encounterId !== transfer.encounter_id)) {
    throw new ValidationError('The shared patient transfer must belong to the request patient and encounter.');
  }
  if (destinationFacilityId && destinationFacilityId !== transfer.destination_facility_id) {
    throw new ValidationError('destinationFacilityId must match the shared patient transfer destination.');
  }
  return {
    patientId: transfer.patient_id as string,
    encounterId: transfer.encounter_id as string,
    destinationFacilityId: transfer.destination_facility_id as string,
    destinationLabel: (transfer.destination_location_name ?? transfer.destination_department_name ?? transfer.external_destination_name ?? transfer.destination_facility_name ?? null) as string | null,
    status: transfer.status as string,
  };
}

async function assertLinkedPatientTransferStatus(
  client: PoolClient,
  scope: Scope,
  transferId: string | null,
  action: string,
) {
  if (!transferId) return;
  const requiredStatus = action === 'depart_pickup'
    ? 'departed'
    : action === 'arrive_destination'
      ? 'arrived'
      : action === 'complete'
        ? 'completed'
        : ['start', 'arrive_pickup', 'load_patient'].includes(action)
          ? 'accepted'
          : null;
  if (!requiredStatus) return;
  const selected = await client.query<DbRow>(`
    SELECT pt.id,pt.status,pt.patient_id,pt.encounter_id
    FROM hms.patient_transfers pt JOIN hms.facilities f ON f.id=pt.facility_id
    WHERE pt.id=$1::uuid AND f.organization_id=$2::uuid FOR SHARE OF pt
  `, [transferId, scope.organizationId]);
  const transfer = selected.rows[0];
  if (!transfer) throw new NotFoundError('The linked shared patient transfer was not found in this organization.');
  if (transfer.status !== requiredStatus) {
    throw new ConflictError(`Advance the linked patient transfer through its existing workflow to '${requiredStatus}' before this ambulance action; current status is '${transfer.status}'.`);
  }
}

export async function listAuthorizedFacilities(auth: AuthContext) {
  const result = await query<DbRow>(`
    SELECT DISTINCT f.id AS "id",f.code AS "code",f.name AS "name"
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$2::uuid
    JOIN hms.user_roles ur ON ur.user_id=u.id AND ur.active=true
      AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now())
    JOIN hms.roles r ON r.id=ur.role_id AND r.active=true AND (r.organization_id=s.organization_id OR r.organization_id IS NULL)
    JOIN hms.role_permissions rp ON rp.role_id=r.id
    JOIN hms.permissions p ON p.id=rp.permission_id AND p.code='ambulance.read'
    JOIN hms.facilities f ON f.organization_id=s.organization_id AND (ur.facility_id IS NULL OR ur.facility_id=f.id)
    WHERE u.auth_user_id=$1::uuid AND u.status='active'
    ORDER BY f.name,f.id
  `, [auth.userId, auth.organizationId]);
  return result.rows;
}

export async function searchStaff(organizationId: string, facilityId: string, search: string) {
  if (search.trim().length < 2) return [];
  const result = await query<DbRow>(`
    SELECT s.id,s.employee_number AS "employeeNumber",s.professional_title AS "professionalTitle",
      coalesce(nullif(btrim(s.display_name),''),nullif(btrim(concat_ws(' ',s.first_name,s.last_name)),'')) AS "displayName"
    FROM hms.staff s
    WHERE s.organization_id=$1::uuid AND s.employment_status='active'
      AND (s.termination_date IS NULL OR s.termination_date>current_date)
      AND EXISTS(SELECT 1 FROM hms.staff_department_assignments da JOIN hms.departments d ON d.id=da.department_id WHERE da.staff_id=s.id AND da.active=true AND (da.starts_at IS NULL OR da.starts_at<=now()) AND (da.ends_at IS NULL OR da.ends_at>=now()) AND d.facility_id=$2::uuid)
      AND (${wordsMatchSql("concat_ws(' ', s.employee_number, s.display_name, s.first_name, s.last_name)", '$3')})
    ORDER BY s.display_name,s.employee_number LIMIT 25
  `, [organizationId, facilityId, `%${search.trim()}%`]);
  return result.rows;
}

export async function searchPatients(organizationId: string, facilityId: string, search: string) {
  if (search.trim().length < 2) return [];
  const result = await query<DbRow>(`
    SELECT DISTINCT p.id,p.medical_record_number AS "medicalRecordNumber",
      coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS "displayName"
    FROM hms.patients p
    JOIN hms.encounters e ON e.patient_id=p.id
    JOIN hms.facilities f ON f.id=e.facility_id AND f.organization_id=p.organization_id
    WHERE p.organization_id=$1::uuid AND e.facility_id=$2::uuid
      AND (${patientSearchSql('p', '$3')})
    ORDER BY p.medical_record_number LIMIT 25
  `, [organizationId, facilityId, `%${search.trim()}%`]);
  return result.rows;
}

export async function getAmbulanceScope(organizationId: string, ambulanceId: string) {
  if (!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const result = await query<{ facility_id: string }>(`
    SELECT a.facility_id FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id
    WHERE a.id=$1::uuid AND f.organization_id=$2::uuid
  `, [ambulanceId, organizationId]);
  return result.rows[0] ?? null;
}

export async function getRequestScope(organizationId: string, requestId: string) {
  if (!isUuid(requestId)) throw new ValidationError('Request ID must be a valid UUID.');
  const result = await query<{ facility_id: string }>(`
    SELECT r.facility_id FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id
    WHERE r.id=$1::uuid AND f.organization_id=$2::uuid
  `, [requestId, organizationId]);
  return result.rows[0] ?? null;
}

export async function getTripScope(organizationId: string, tripId: string) {
  if (!isUuid(tripId)) throw new ValidationError('Trip ID must be a valid UUID.');
  const result = await query<{ facility_id: string }>(`
    SELECT r.facility_id FROM hms.ambulance_transports t
    JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
    JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id
    JOIN hms.facilities f ON f.id=r.facility_id
    WHERE t.id=$1::uuid AND f.organization_id=$2::uuid
  `, [tripId, organizationId]);
  return result.rows[0] ?? null;
}

export async function getHandoverScope(organizationId: string, handoverId: string) {
  if (!isUuid(handoverId)) throw new ValidationError('Handover ID must be a valid UUID.');
  const result = await query<{ facility_id: string }>(`
    SELECT r.facility_id FROM hms.ambulance_handovers h
    JOIN hms.ambulance_transports t ON t.id=h.ambulance_transport_id
    JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
    JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id
    JOIN hms.facilities f ON f.id=r.facility_id
    WHERE h.id=$1::uuid AND f.organization_id=$2::uuid
  `, [handoverId, organizationId]);
  return result.rows[0] ?? null;
}

export async function getCrewAssignmentScope(organizationId: string, assignmentId: string) {
  if (!isUuid(assignmentId)) throw new ValidationError('Crew assignment ID must be a valid UUID.');
  const result = await query<{ facility_id: string }>(`
    SELECT a.facility_id FROM hms.ambulance_crew_assignments c
    JOIN hms.ambulances a ON a.id=c.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id
    WHERE c.id=$1::uuid AND f.organization_id=$2::uuid
  `, [assignmentId, organizationId]);
  return result.rows[0] ?? null;
}

const ambulanceSelect = `
  SELECT a.id,a.facility_id AS "facilityId",f.name AS "facilityName",a.asset_id AS "assetId",
    a.ambulance_code AS "ambulanceCode",a.registration_number AS "registrationNumber",
    a.vehicle_type AS "vehicleType",a.make,a.model,a.year,a.capacity,
    a.base_location_id AS "baseLocationId",l.name AS "baseLocationName",a.status,a.version,a.is_active AS "isActive",
    a.oxygen_available AS "oxygenAvailable",a.ventilator_available AS "ventilatorAvailable",
    a.cardiac_monitor_available AS "cardiacMonitorAvailable",a.defibrillator_available AS "defibrillatorAvailable",
    a.notes,a.created_at AS "createdAt",a.updated_at AS "updatedAt",
    active.dispatch_id AS "currentDispatchId",active.request_number AS "currentRequestNumber",
    active.transport_status AS "currentTripStatus",active.patient_name AS "currentPatientName",
    (SELECT count(*)::int FROM hms.ambulance_crew_assignments c WHERE c.ambulance_id=a.id AND c.assigned_until IS NULL) AS "activeCrewCount"
  FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id
  LEFT JOIN hms.locations l ON l.id=a.base_location_id
  LEFT JOIN LATERAL (
    SELECT d.id AS dispatch_id,r.request_number,t.status AS transport_status,
      coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS patient_name
    FROM hms.ambulance_dispatches d
    JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id
    LEFT JOIN LATERAL (SELECT x.status FROM hms.ambulance_transports x WHERE x.ambulance_dispatch_id=d.id ORDER BY x.created_at DESC LIMIT 1) t ON true
    LEFT JOIN hms.patients p ON p.id=r.patient_id
    WHERE d.ambulance_id=a.id AND d.status IN ('assigned','dispatched')
    ORDER BY d.created_at DESC LIMIT 1
  ) active ON true
`;

export async function searchAmbulances(auth: AuthContext, params: URLSearchParams): Promise<Page<DbRow>> {
  const facilityId = uuid(params.get('facilityId'), 'facilityId');
  const { limit, offset, page } = parseLimitOffset(params);
  const status = params.get('status');
  if (status && !isVehicleStatus(status)) throw new ValidationError('status is not a supported ambulance status.');
  const [rows, total] = await Promise.all([
    query<DbRow>(`${ambulanceSelect} WHERE f.organization_id=$1::uuid AND a.facility_id=$2::uuid AND ($3::text IS NULL OR a.status=$3) ORDER BY a.ambulance_code,a.id LIMIT $4 OFFSET $5`, [auth.organizationId, facilityId, status, limit, offset]),
    query<{ count: number }>(`SELECT count(*)::int AS count FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE f.organization_id=$1::uuid AND a.facility_id=$2::uuid AND ($3::text IS NULL OR a.status=$3)`, [auth.organizationId, facilityId, status]),
  ]);
  return { data: rows.rows, meta: { total: total.rows[0]?.count ?? 0, page, limit, totalPages: Math.ceil((total.rows[0]?.count ?? 0) / limit) } };
}

export async function getAmbulance(organizationId: string, ambulanceId: string) {
  if (!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const result = await query<DbRow>(`${ambulanceSelect} WHERE f.organization_id=$1::uuid AND a.id=$2::uuid`, [organizationId, ambulanceId]);
  if (!result.rows[0]) throw new NotFoundError('Ambulance was not found in this organization.');
  return result.rows[0];
}

export async function createAmbulance(scope: Scope, key: string, raw: unknown) {
  const body = object(raw);
  const supported = new Set(['facilityId','ambulanceCode','assetId','registrationNumber','vehicleType','make','model','year','capacity','baseLocationId','oxygenAvailable','ventilatorAvailable','cardiacMonitorAvailable','defibrillatorAvailable','notes']);
  if (Object.keys(body).some((field) => !supported.has(field))) throw new ValidationError('The ambulance record contains unsupported fields.');
  const facilityId = uuid(body.facilityId, 'facilityId')!;
  const ambulanceCode = text(body.ambulanceCode, 'ambulanceCode', 100)!;
  const assetId = uuid(body.assetId, 'assetId', true);
  const registrationNumber = nullableText(body.registrationNumber, 'registrationNumber', 100);
  const vehicleType = nullableText(body.vehicleType, 'vehicleType', 50);
  const make = nullableText(body.make, 'make', 100);
  const model = nullableText(body.model, 'model', 100);
  const year = integer(body.year, 'year', 1900, new Date().getUTCFullYear() + 2, true);
  const capacity = integer(body.capacity, 'capacity', 1, 100, true);
  const baseLocationId = uuid(body.baseLocationId, 'baseLocationId', true);
  const oxygen = bool(body.oxygenAvailable, 'oxygenAvailable', false);
  const ventilator = bool(body.ventilatorAvailable, 'ventilatorAvailable', false);
  const cardiac = bool(body.cardiacMonitorAvailable, 'cardiacMonitorAvailable', false);
  const defibrillator = bool(body.defibrillatorAvailable, 'defibrillatorAvailable', false);
  const notes = nullableText(body.notes, 'notes', 5000);
  return mutate(scope, facilityId, key, 'ambulance.create', body, 'ambulance', async (client) => {
    await assertFacility(client, scope.organizationId, facilityId);
    if (assetId) {
      const asset = await client.query(`SELECT 1 FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid AND (facility_id IS NULL OR facility_id=$3::uuid)`, [assetId,scope.organizationId,facilityId]);
      if (!asset.rowCount) throw new ValidationError('assetId must identify an asset in this organization and facility.');
    }
    if (baseLocationId) {
      const location = await client.query(`SELECT 1 FROM hms.locations l JOIN hms.facilities f ON f.id=l.facility_id WHERE l.id=$1::uuid AND f.organization_id=$2::uuid AND l.facility_id=$3::uuid`, [baseLocationId, scope.organizationId, facilityId]);
      if (!location.rowCount) throw new ValidationError('baseLocationId must identify a location in the selected facility.');
    }
    const result = await client.query<{ id: string; status: string }>(`
      INSERT INTO hms.ambulances(facility_id,ambulance_code,asset_id,registration_number,vehicle_type,make,model,year,capacity,base_location_id,oxygen_available,ventilator_available,cardiac_monitor_available,defibrillator_available,notes)
      VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10::uuid,$11,$12,$13,$14,$15) RETURNING id,status
    `, [facilityId,ambulanceCode,assetId,registrationNumber,vehicleType,make,model,year,capacity,baseLocationId,oxygen,ventilator,cardiac,defibrillator,notes]);
    return { id: result.rows[0].id, resourceType: 'ambulance', status: result.rows[0].status };
  });
}

const ambulancePatchColumns: Record<string, string> = {
  assetId: 'asset_id', registrationNumber: 'registration_number', vehicleType: 'vehicle_type', make: 'make', model: 'model', year: 'year',
  capacity: 'capacity', baseLocationId: 'base_location_id', status: 'status', isActive: 'is_active',
  oxygenAvailable: 'oxygen_available', ventilatorAvailable: 'ventilator_available',
  cardiacMonitorAvailable: 'cardiac_monitor_available', defibrillatorAvailable: 'defibrillator_available', notes: 'notes',
};

export async function updateAmbulance(scope: Scope, ambulanceId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  const expected = expectedVersion(body.expectedVersion);
  const patch = Object.entries(body).filter(([name]) => name !== 'expectedVersion');
  if (patch.some(([name]) => name === 'facilityId')) throw new ValidationError('facilityId cannot be changed on an ambulance.');
  if (patch.length === 0 || patch.some(([name]) => !ambulancePatchColumns[name])) throw new ValidationError('Provide one or more supported ambulance fields to update.');
  return mutate(scope, facilityId, key, 'ambulance.update', { ambulanceId, body }, 'ambulance', async (client) => {
    const current = await client.query<DbRow>(`SELECT a.* FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF a`, [ambulanceId, facilityId, scope.organizationId]);
    if (!current.rows[0]) throw new NotFoundError('Ambulance was not found in this organization.');
    assertVersion(current.rows[0].version, expected, 'Ambulance');
    const values: unknown[] = [ambulanceId];
    const sets = patch.map(([name, value]) => {
      const column = ambulancePatchColumns[name];
      let parsed: unknown = value;
      if (name === 'registrationNumber') parsed = nullableText(value, name, 100);
      else if (name === 'vehicleType') parsed = nullableText(value, name, 50);
      else if (name === 'make' || name === 'model') parsed = nullableText(value, name, 100);
      else if (name === 'notes') parsed = nullableText(value, name, 5000);
      else if (name === 'year') parsed = integer(value, name, 1900, new Date().getUTCFullYear() + 2, true);
      else if (name === 'capacity') parsed = integer(value, name, 1, 100, true);
      else if (name === 'baseLocationId') parsed = uuid(value, name, true);
      else if (name === 'assetId') parsed = uuid(value, name, true);
      else if (name === 'isActive' || name.endsWith('Available')) parsed = bool(value, name);
      else if (name === 'status') {
        parsed = text(value, name, 40);
        if (!isVehicleStatus(parsed)) throw new ValidationError('status must be available, maintenance, or out_of_service.');
        if (!canTransitionVehicleStatus(String(current.rows[0].status), parsed)) {
          throw new ConflictError(`Ambulance status cannot transition from '${String(current.rows[0].status)}' to '${parsed}'.`);
        }
      }
      values.push(parsed);
      return `${column}=$${values.length}`;
    });
    if (body.baseLocationId) {
      const locationId = uuid(body.baseLocationId, 'baseLocationId', true);
      const location = await client.query(`SELECT 1 FROM hms.locations l WHERE l.id=$1::uuid AND l.facility_id=$2::uuid`, [locationId, facilityId]);
      if (!location.rowCount) throw new ValidationError('baseLocationId must identify a location in the selected facility.');
    }
    if (body.assetId) {
      const assetId = uuid(body.assetId, 'assetId', true);
      const asset = await client.query(`SELECT 1 FROM hms.assets WHERE id=$1::uuid AND organization_id=$2::uuid AND (facility_id IS NULL OR facility_id=$3::uuid)`, [assetId,scope.organizationId,facilityId]);
      if (!asset.rowCount) throw new ValidationError('assetId must identify an asset in this organization and facility.');
    }
    if (patch.some(([name]) => name === 'status' || name === 'isActive')) {
      const active = await client.query(`SELECT 1 FROM hms.ambulance_dispatches WHERE ambulance_id=$1::uuid AND status IN ('assigned','dispatched') LIMIT 1`, [ambulanceId]);
      if (active.rowCount) throw new ConflictError('An ambulance with an active dispatch cannot have its status or active state changed.');
    }
    values.push(expected);
    const updated = await client.query<{ status: string; version: number }>(`UPDATE hms.ambulances SET ${sets.join(',')},version=version+1,updated_at=now() WHERE id=$1::uuid AND version=$${values.length} RETURNING status,version`, values);
    if (!updated.rows[0]) throw new ConflictError('Ambulance version is stale. Reload the record and retry.');
    return { id: ambulanceId, resourceType: 'ambulance', status: updated.rows[0].status, version: updated.rows[0].version, previousVersion: expected };
  });
}

export async function listRequests(auth: AuthContext, params: URLSearchParams): Promise<Page<DbRow>> {
  const facilityId = uuid(params.get('facilityId'), 'facilityId')!;
  const { limit, offset, page } = parseLimitOffset(params);
  const status = params.get('status');
  if (status && status.length > 40) throw new ValidationError('status must be 40 characters or fewer.');
  const filter = `f.organization_id=$1::uuid AND r.facility_id=$2::uuid AND ($3::text IS NULL OR r.status=$3)`;
  const select = `
    SELECT r.id,r.facility_id AS "facilityId",r.request_number AS "requestNumber",r.requested_at AS "requestedAt",
      r.requested_by AS "requestedBy",r.request_source AS "requestSource",r.caller_name AS "callerName",r.caller_phone AS "callerPhone",r.pickup_latitude::float8 AS "pickupLatitude",r.pickup_longitude::float8 AS "pickupLongitude",r.transport_type AS "transportType",
      r.priority,r.reason,r.clinical_information AS "clinicalInformation",r.pickup_location AS "pickupLocation",
      r.pickup_facility_id AS "pickupFacilityId",r.destination_location AS "destinationLocation",
      r.destination_facility_id AS "destinationFacilityId",r.requested_pickup_time AS "requestedPickupTime",
      r.special_requirements AS "specialRequirements",r.oxygen_required AS "oxygenRequired",
      r.ventilator_required AS "ventilatorRequired",r.medical_escort_required AS "medicalEscortRequired",
      r.status,r.version,r.patient_transfer_id AS "patientTransferId",pt.status AS "patientTransferStatus",
      r.cancellation_reason AS "cancellationReason",r.created_at AS "createdAt",r.updated_at AS "updatedAt",
      r.patient_id AS "patientId",p.medical_record_number AS "medicalRecordNumber",
      coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS "patientName",
      d.id AS "dispatchId",a.ambulance_code AS "ambulanceCode",d.status AS "dispatchStatus",t.id AS "tripId",t.status AS "tripStatus"
    FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id
    LEFT JOIN hms.patients p ON p.id=r.patient_id
    LEFT JOIN hms.patient_transfers pt ON pt.id=r.patient_transfer_id
    LEFT JOIN LATERAL (SELECT x.* FROM hms.ambulance_dispatches x WHERE x.ambulance_request_id=r.id ORDER BY x.created_at DESC LIMIT 1) d ON true
    LEFT JOIN hms.ambulances a ON a.id=d.ambulance_id
    LEFT JOIN LATERAL (SELECT x.id,x.status FROM hms.ambulance_transports x WHERE x.ambulance_dispatch_id=d.id ORDER BY x.created_at DESC LIMIT 1) t ON true
    WHERE ${filter}`;
  const [rows, total] = await Promise.all([
    query<DbRow>(`${select} ORDER BY r.requested_at DESC,r.id DESC LIMIT $4 OFFSET $5`, [auth.organizationId, facilityId, status, limit, offset]),
    query<{ count: number }>(`SELECT count(*)::int AS count FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id WHERE ${filter}`, [auth.organizationId, facilityId, status]),
  ]);
  return { data: rows.rows, meta: { total: total.rows[0]?.count ?? 0, page, limit, totalPages: Math.ceil((total.rows[0]?.count ?? 0) / limit) } };
}

export async function getRequest(organizationId: string, requestId: string) {
  if (!isUuid(requestId)) throw new ValidationError('Request ID must be a valid UUID.');
  const result = await query<DbRow>(`
    SELECT r.id,r.facility_id AS "facilityId",r.request_number AS "requestNumber",r.requested_at AS "requestedAt",
      r.requested_by AS "requestedBy",r.request_source AS "requestSource",r.caller_name AS "callerName",r.caller_phone AS "callerPhone",r.pickup_latitude::float8 AS "pickupLatitude",r.pickup_longitude::float8 AS "pickupLongitude",r.transport_type AS "transportType",r.priority,
      r.reason,r.clinical_information AS "clinicalInformation",r.pickup_location AS "pickupLocation",r.pickup_facility_id AS "pickupFacilityId",
      r.destination_location AS "destinationLocation",r.destination_facility_id AS "destinationFacilityId",r.requested_pickup_time AS "requestedPickupTime",
      r.special_requirements AS "specialRequirements",r.oxygen_required AS "oxygenRequired",r.ventilator_required AS "ventilatorRequired",
      r.medical_escort_required AS "medicalEscortRequired",r.status,r.version,r.patient_transfer_id AS "patientTransferId",
      pt.status AS "patientTransferStatus",r.cancellation_reason AS "cancellationReason",r.created_at AS "createdAt",
      r.updated_at AS "updatedAt",r.patient_id AS "patientId",r.encounter_id AS "encounterId",r.admission_id AS "admissionId",
      p.medical_record_number AS "medicalRecordNumber",coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS "patientName"
    FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id LEFT JOIN hms.patients p ON p.id=r.patient_id
    LEFT JOIN hms.patient_transfers pt ON pt.id=r.patient_transfer_id
    WHERE r.id=$1::uuid AND f.organization_id=$2::uuid
  `, [requestId, organizationId]);
  if (!result.rows[0]) throw new NotFoundError('Transport request was not found in this organization.');
  return result.rows[0];
}

async function validatePatientLinks(client: PoolClient, scope: Scope, facilityId: string, patientId: string | null, encounterId: string | null, admissionId: string | null) {
  if (encounterId && !patientId) throw new ValidationError('patientId is required when encounterId is supplied.');
  if (admissionId && !patientId) throw new ValidationError('patientId is required when admissionId is supplied.');
  if (patientId) {
    const patient = await client.query(`SELECT 1 FROM hms.patients WHERE id=$1::uuid AND organization_id=$2::uuid`, [patientId, scope.organizationId]);
    if (!patient.rowCount) throw new ValidationError('patientId must identify a patient in this organization.');
  }
  if (encounterId) {
    const encounter = await client.query(`SELECT e.patient_id FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id WHERE e.id=$1::uuid AND f.organization_id=$2::uuid AND e.facility_id=$3::uuid`, [encounterId, scope.organizationId, facilityId]);
    if (!encounter.rows[0] || encounter.rows[0].patient_id !== patientId) throw new ValidationError('encounterId must belong to the selected patient and facility.');
  }
  if (admissionId) {
    const admission = await client.query(`SELECT a.patient_id FROM hms.admissions a JOIN hms.encounters e ON e.id=a.encounter_id JOIN hms.facilities f ON f.id=e.facility_id WHERE a.id=$1::uuid AND f.organization_id=$2::uuid AND e.facility_id=$3::uuid`, [admissionId, scope.organizationId, facilityId]);
    if (!admission.rows[0] || admission.rows[0].patient_id !== patientId) throw new ValidationError('admissionId must belong to the selected patient and facility.');
  }
}

// Note 111: one counter for the whole hospital (two requests were both AMB-000006).
async function nextNumber(client: PoolClient, organizationId: string, _facilityId: string, key: string, prefix: string) {
  return nextOrganizationNumber(client, organizationId, key, prefix);
}

/** Caller name/phone and optional GPS pickup point (migration 20261123_ambulance_caller_details). */
function callerDetails(body: Record<string, unknown>) {
  const callerName = nullableText(body.callerName, 'callerName', 160);
  const callerPhone = nullableText(body.callerPhone, 'callerPhone', 30);
  // Note 112: the normal Somaliland phone rule (mobile 9 digits starting 6 or 9, landline 7 digits starting 2).
  if (callerPhone && (/[^\d+().\-\s]/.test(callerPhone) || !isValidLocalPhone(localPhoneDigits(callerPhone)))) throw new ValidationError('Enter a valid caller phone number, for example 63 412 3456.');
  const coordinate = (value: unknown, name: string, limit: number) => {
    if (value === undefined || value === null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || Math.abs(n) > limit) throw new ValidationError(`${name} must be a number from -${limit} to ${limit}.`);
    return Math.round(n * 1e6) / 1e6;
  };
  const pickupLatitude = coordinate(body.pickupLatitude, 'pickupLatitude', 90);
  const pickupLongitude = coordinate(body.pickupLongitude, 'pickupLongitude', 180);
  if ((pickupLatitude === null) !== (pickupLongitude === null)) throw new ValidationError('Send both pickupLatitude and pickupLongitude, or neither.');
  return { callerName, callerPhone, pickupLatitude, pickupLongitude };
}

export async function createRequest(scope: Scope, key: string, raw: unknown) {
  const body = object(raw);
  const supported = new Set(['facilityId','patientId','encounterId','admissionId','patientTransferId','requestSource','transportType','priority','reason','clinicalInformation','pickupLocation','pickupFacilityId','destinationLocation','destinationFacilityId','requestedPickupTime','specialRequirements','oxygenRequired','ventilatorRequired','medicalEscortRequired','callerName','callerPhone','pickupLatitude','pickupLongitude']);
  if (Object.keys(body).some((field) => !supported.has(field))) throw new ValidationError('The transport request contains unsupported fields.');
  const facilityId = uuid(body.facilityId, 'facilityId')!;
  let patientId = uuid(body.patientId, 'patientId', true);
  let encounterId = uuid(body.encounterId, 'encounterId', true);
  const admissionId = uuid(body.admissionId, 'admissionId', true);
  const patientTransferId = uuid(body.patientTransferId, 'patientTransferId', true);
  const reason = text(body.reason, 'reason', 5000)!;
  // Note 112: reason, pickup and destination must be real words ("bmn → m mn" was saved before).
  for (const [value, label, min] of [[reason, 'Reason', 5], [body.pickupLocation, 'Pickup location', 3], [body.destinationLocation, 'Destination', 3]] as const) {
    if (label !== 'Reason' && (value === undefined || value === null || value === '')) continue;
    const problem = realTextProblem(String(value), label, min);
    if (problem) throw new ValidationError(problem);
  }
  const common = {
    requestSource: nullableText(body.requestSource, 'requestSource', 50),
    transportType: nullableText(body.transportType, 'transportType', 50),
    priority: nullableText(body.priority, 'priority', 30),
    clinicalInformation: nullableText(body.clinicalInformation, 'clinicalInformation', 10000),
    pickupLocation: nullableText(body.pickupLocation, 'pickupLocation', 500),
    pickupFacilityId: uuid(body.pickupFacilityId, 'pickupFacilityId', true),
    destinationLocation: nullableText(body.destinationLocation, 'destinationLocation', 500),
    destinationFacilityId: uuid(body.destinationFacilityId, 'destinationFacilityId', true),
    requestedPickupTime: body.requestedPickupTime === undefined || body.requestedPickupTime === null || body.requestedPickupTime === '' ? null : new Date(String(body.requestedPickupTime)),
    specialRequirements: nullableText(body.specialRequirements, 'specialRequirements', 5000),
    oxygenRequired: bool(body.oxygenRequired, 'oxygenRequired', false),
    ventilatorRequired: bool(body.ventilatorRequired, 'ventilatorRequired', false),
    medicalEscortRequired: bool(body.medicalEscortRequired, 'medicalEscortRequired', false),
    ...callerDetails(body),
  };
  if (common.requestedPickupTime && Number.isNaN(common.requestedPickupTime.valueOf())) throw new ValidationError('requestedPickupTime must be a valid date and time.');
  return mutate(scope, facilityId, key, 'ambulance_request.create', body, 'ambulance_request', async (client, actor) => {
    await assertFacility(client, scope.organizationId, facilityId);
    if (patientTransferId) {
      const transfer = await validatePatientTransferLink(client, scope, facilityId, patientTransferId, patientId, encounterId, common.destinationFacilityId);
      patientId = transfer.patientId;
      encounterId = transfer.encounterId;
      common.destinationFacilityId = transfer.destinationFacilityId;
      if (!common.destinationLocation) common.destinationLocation = transfer.destinationLabel;
    }
    await validatePatientLinks(client, scope, facilityId, patientId, encounterId, admissionId);
    for (const relatedFacility of [common.pickupFacilityId, common.destinationFacilityId]) {
      if (relatedFacility) await assertFacility(client, scope.organizationId, relatedFacility);
    }
    const requestNumber = await nextNumber(client, scope.organizationId, facilityId, 'AMBULANCE-REQUEST', 'AMB-');
    const result = await client.query<{ id: string; status: string }>(`
      INSERT INTO hms.ambulance_requests(
        facility_id,patient_id,encounter_id,admission_id,request_number,requested_by,request_source,transport_type,priority,reason,
        clinical_information,pickup_location,pickup_facility_id,destination_location,destination_facility_id,requested_pickup_time,
        special_requirements,oxygen_required,ventilator_required,medical_escort_required,patient_transfer_id,status,
        caller_name,caller_phone,pickup_latitude,pickup_longitude
      ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::uuid,$7,$8,$9,$10,$11,$12,$13::uuid,$14,$15::uuid,$16,$17,$18,$19,$20,$21::uuid,'requested',$22,$23,$24,$25)
      RETURNING id,status
    `, [facilityId,patientId,encounterId,admissionId,requestNumber,actor.appUserId,common.requestSource,common.transportType,common.priority,reason,
      common.clinicalInformation,common.pickupLocation,common.pickupFacilityId,common.destinationLocation,common.destinationFacilityId,common.requestedPickupTime,
      common.specialRequirements,common.oxygenRequired,common.ventilatorRequired,common.medicalEscortRequired,patientTransferId,
      common.callerName,common.callerPhone,common.pickupLatitude,common.pickupLongitude]);
    return { id: result.rows[0].id, resourceType: 'ambulance_request', status: result.rows[0].status };
  });
}

export async function updateRequest(scope: Scope, requestId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  const action = body.action;
  if (action === 'cancel') {
    if (Object.keys(body).some((field) => !['action','cancellationReason','expectedVersion'].includes(field))) throw new ValidationError('The cancellation request contains unsupported fields.');
    const expected = expectedVersion(body.expectedVersion);
    const reason = text(body.cancellationReason, 'cancellationReason', 2000)!;
    return mutate(scope, facilityId, key, 'ambulance_request.cancel', { requestId, body }, 'ambulance_request', async (client) => {
      const result = await client.query<{ status: string; patient_id: string | null; version: number }>(`
        SELECT r.status,r.patient_id,r.version FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id
        WHERE r.id=$1::uuid AND r.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF r
      `, [requestId,facilityId,scope.organizationId]);
      const request = result.rows[0];
      if (!request) throw new NotFoundError('Transport request was not found in this organization.');
      assertVersion(request.version, expected, 'Transport request');
      if (request.status !== 'requested' && request.status !== 'assigned') throw new ConflictError(`A request in '${request.status}' status cannot be cancelled.`);
      const dispatches = await client.query<{ id: string; ambulance_id: string }>(`SELECT id,ambulance_id FROM hms.ambulance_dispatches WHERE ambulance_request_id=$1::uuid AND status='assigned' ORDER BY id FOR UPDATE`, [requestId]);
      for (const row of dispatches.rows) {
        const vehicle = await client.query<{ is_active: boolean }>(`SELECT is_active FROM hms.ambulances WHERE id=$1::uuid AND facility_id=$2::uuid FOR UPDATE`, [row.ambulance_id,facilityId]);
        const dispatch = await client.query<{ id: string }>(`SELECT id FROM hms.ambulance_dispatches WHERE id=$1::uuid AND ambulance_request_id=$2::uuid AND status='assigned' FOR UPDATE`, [row.id,requestId]);
        if (!dispatch.rows[0]) throw new ConflictError('The assigned dispatch changed before cancellation.');
        await client.query(`SELECT id FROM hms.ambulance_transports WHERE ambulance_dispatch_id=$1::uuid AND status='planned' ORDER BY id FOR UPDATE`, [row.id]);
        await client.query(`UPDATE hms.ambulance_dispatches SET status='cancelled',version=version+1 WHERE id=$1::uuid`, [row.id]);
        await client.query(`UPDATE hms.ambulance_transports SET status='cancelled',version=version+1,updated_at=now() WHERE ambulance_dispatch_id=$1::uuid AND status='planned'`, [row.id]);
        if (vehicle.rows[0]?.is_active) await releaseVehicleAfterDispatch(client, row.ambulance_id, facilityId, row.id);
      }
      await client.query(`UPDATE hms.ambulance_requests SET status='cancelled',cancellation_reason=$2,version=version+1,updated_at=now() WHERE id=$1::uuid`, [requestId,reason]);
      return { id: requestId, resourceType: 'ambulance_request', status: 'cancelled', version: expected + 1, previousVersion: expected };
    });
  }
  if (action !== undefined) throw new ValidationError('action must be cancel.');
  const fields: Record<string, { column: string; max: number }> = {
    requestSource: { column: 'request_source', max: 50 }, transportType: { column: 'transport_type', max: 50 },
    priority: { column: 'priority', max: 30 }, reason: { column: 'reason', max: 5000 },
    clinicalInformation: { column: 'clinical_information', max: 10000 }, pickupLocation: { column: 'pickup_location', max: 500 },
    destinationLocation: { column: 'destination_location', max: 500 }, specialRequirements: { column: 'special_requirements', max: 5000 },
  };
  const expected = expectedVersion(body.expectedVersion);
  const entries = Object.entries(body).filter(([name]) => name !== 'expectedVersion');
  if (!entries.length || entries.some(([name]) => !fields[name])) throw new ValidationError('Provide supported request fields or action: cancel.');
  return mutate(scope, facilityId, key, 'ambulance_request.update', { requestId, body }, 'ambulance_request', async (client) => {
    const selected = await client.query<{ status: string; version: number }>(`SELECT r.status,r.version FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id WHERE r.id=$1::uuid AND r.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF r`, [requestId,facilityId,scope.organizationId]);
    if (!selected.rows[0]) throw new NotFoundError('Transport request was not found in this organization.');
    assertVersion(selected.rows[0].version, expected, 'Transport request');
    if (selected.rows[0].status !== 'requested') throw new ConflictError('Only a requested transport can be edited.');
    const values: unknown[] = [requestId];
    const sets = entries.map(([name,value]) => {
      const field = fields[name];
      values.push(text(value,name,field.max));
      return `${field.column}=$${values.length}`;
    });
    values.push(expected);
    const updated = await client.query<{ version: number }>(`UPDATE hms.ambulance_requests SET ${sets.join(',')},version=version+1,updated_at=now() WHERE id=$1::uuid AND version=$${values.length} RETURNING version`, values);
    if (!updated.rows[0]) throw new ConflictError('Transport request version is stale. Reload the record and retry.');
    return { id: requestId, resourceType: 'ambulance_request', status: 'requested', version: updated.rows[0].version, previousVersion: expected };
  });
}

export async function dispatchRequest(scope: Scope, requestId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  if (Object.keys(body).some((field) => !['ambulanceId','expectedVersion','ambulanceExpectedVersion','crewNotes'].includes(field))) throw new ValidationError('The dispatch request contains unsupported fields.');
  const requestExpectedVersion = expectedVersion(body.expectedVersion);
  const ambulanceExpectedVersion = expectedVersion(body.ambulanceExpectedVersion, 'ambulanceExpectedVersion');
  const ambulanceId = uuid(body.ambulanceId, 'ambulanceId')!;
  const crewNotes = nullableText(body.crewNotes, 'crewNotes', 5000);
  return mutate(scope, facilityId, key, 'ambulance_request.dispatch', { requestId, body }, 'ambulance_dispatch', async (client) => {
    const requestResult = await client.query<DbRow>(`
      SELECT r.* FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id
      WHERE r.id=$1::uuid AND r.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF r
    `, [requestId,facilityId,scope.organizationId]);
    const request = requestResult.rows[0];
    if (!request) throw new NotFoundError('Transport request was not found in this organization.');
    assertVersion(request.version, requestExpectedVersion, 'Transport request');
    if (request.status !== 'requested') throw new ConflictError(`A request in '${String(request.status)}' status cannot be dispatched.`);
    const ambulanceResult = await client.query<DbRow>(`SELECT a.* FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF a`, [ambulanceId,facilityId,scope.organizationId]);
    const ambulance = ambulanceResult.rows[0];
    if (!ambulance) throw new ValidationError('ambulanceId must identify an ambulance in the request facility.');
    assertVersion(ambulance.version, ambulanceExpectedVersion, 'Ambulance');
    const available = await client.query(`SELECT 1 FROM hms.ambulance_dispatches WHERE ambulance_id=$1::uuid AND status IN ('assigned','dispatched') LIMIT 1`, [ambulanceId]);
    if (ambulance.is_active !== true || ambulance.status !== 'available' || available.rowCount) throw new ConflictError('The selected ambulance is inactive or unavailable.');
    if (request.oxygen_required && ambulance.oxygen_available !== true) throw new ConflictError('The selected ambulance does not have the required oxygen equipment.');
    if (request.ventilator_required && ambulance.ventilator_available !== true) throw new ConflictError('The selected ambulance does not have the required ventilator equipment.');
    if (request.patient_transfer_id) {
      const transfer = await validatePatientTransferLink(client, scope, facilityId, request.patient_transfer_id, request.patient_id, request.encounter_id, request.destination_facility_id);
      if (transfer.status !== 'accepted') throw new ConflictError('The linked shared patient transfer must be accepted before dispatch.');
    }
    const crewResult = await client.query<{ staff_id: string; is_lead: boolean; role: string }>(`
      SELECT c.staff_id,c.is_lead,c.role FROM hms.ambulance_crew_assignments c JOIN hms.staff s ON s.id=c.staff_id
      WHERE c.ambulance_id=$1::uuid AND c.assigned_until IS NULL AND s.organization_id=$2::uuid AND s.employment_status='active'
      ORDER BY c.is_lead DESC,c.assigned_from,c.id FOR UPDATE OF c
    `, [ambulanceId,scope.organizationId]);
    const selectedStaffId = crewResult.rows.find((row) => row.is_lead)?.staff_id ?? (crewResult.rows.length === 1 ? crewResult.rows[0].staff_id : null);
    // Note 110: say how to fix it.
    if (!selectedStaffId) throw new ValidationError(crewResult.rows.length ? 'This ambulance has more than one crew member and no lead. Open Fleet, Manage crew on this ambulance, and tick Lead crew member for one of them.' : 'This ambulance has no crew yet. Open Fleet, Manage crew on this ambulance, add the driver as lead crew member, then press Assign & prepare trip again.');
    if (request.medical_escort_required && crewResult.rows.length < 2) throw new ConflictError('This request requires a medical escort and the ambulance needs at least two active crew members.');
    const escortRoles = configuredEscortRoles();
    if (request.medical_escort_required && escortRoles.length && !crewResult.rows.some((row) => escortRoles.includes(row.role.trim().toLocaleLowerCase()))) {
      throw new ConflictError('The active crew does not include a configured medical escort role.');
    }
    // Note 141: short yearly number for the whole hospital (DSP-2026-00001), not DSP-<facility id>-000001.
    const dispatchYear = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date()).slice(0, 4);
    const dispatchNumber = await nextOrganizationNumber(client, scope.organizationId, `AMBULANCE-DISPATCH-${dispatchYear}`, `DSP-${dispatchYear}-`, 5);
    const dispatch = await client.query<{ id: string }>(`
      INSERT INTO hms.ambulance_dispatches(ambulance_request_id,ambulance_id,dispatch_number,dispatch_staff_id,crew_notes,status)
      VALUES ($1::uuid,$2::uuid,$3,$4::uuid,$5,'assigned') RETURNING id
    `, [requestId,ambulanceId,dispatchNumber,selectedStaffId,crewNotes]);
    const trip = await client.query<{ id: string; status: string }>(`
      INSERT INTO hms.ambulance_transports(ambulance_dispatch_id,patient_id,pickup_location,destination_location,status)
      VALUES ($1::uuid,$2::uuid,$3,$4,'planned') RETURNING id,status
    `, [dispatch.rows[0].id,request.patient_id ?? null,request.pickup_location ?? null,request.destination_location ?? null]);
    await client.query(`UPDATE hms.ambulance_requests SET status='assigned',version=version+1,updated_at=now() WHERE id=$1::uuid`, [requestId]);
    await client.query(`UPDATE hms.ambulances SET status='dispatched',version=version+1,updated_at=now() WHERE id=$1::uuid`, [ambulanceId]);
    return { id: dispatch.rows[0].id, resourceType: 'ambulance_dispatch', status: 'assigned', relatedId: trip.rows[0].id, version: 1 };
  });
}

const tripSelect = `
  SELECT t.id,t.version,t.ambulance_dispatch_id AS "dispatchId",t.patient_id AS "patientId",t.started_at AS "startedAt",
    t.pickup_arrival_at AS "pickupArrivalAt",t.patient_loaded_at AS "patientLoadedAt",t.departed_pickup_at AS "departedPickupAt",
    t.arrived_destination_at AS "arrivedDestinationAt",t.patient_handover_at AS "patientHandoverAt",t.completed_at AS "completedAt",
    t.pickup_location AS "pickupLocation",t.destination_location AS "destinationLocation",t.distance_km AS "distanceKm",
    t.travel_notes AS "travelNotes",t.clinical_condition_at_departure AS "clinicalConditionAtDeparture",
    t.clinical_condition_at_arrival AS "clinicalConditionAtArrival",t.complications,t.status,t.created_at AS "createdAt",t.updated_at AS "updatedAt",
    d.dispatch_number AS "dispatchNumber",d.status AS "dispatchStatus",d.ambulance_id AS "ambulanceId",a.ambulance_code AS "ambulanceCode",
    a.registration_number AS "registrationNumber",d.dispatch_staff_id AS "dispatchStaffId",
    coalesce(nullif(btrim(st.display_name),''),nullif(btrim(concat_ws(' ',st.first_name,st.last_name)),'')) AS "crewName",
    r.id AS "requestId",r.request_number AS "requestNumber",r.priority,r.reason,r.facility_id AS "facilityId",
    r.patient_transfer_id AS "patientTransferId",pt.status AS "patientTransferStatus",
    latest_handover.id AS "handoverId",latest_handover.acknowledgement AS "handoverAcknowledged",
    latest_handover.received_by AS "handoverReceivedBy",
    coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS "patientName",
    p.medical_record_number AS "medicalRecordNumber"
  FROM hms.ambulance_transports t JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
  JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.ambulances a ON a.id=d.ambulance_id
  JOIN hms.facilities f ON f.id=r.facility_id LEFT JOIN hms.patients p ON p.id=t.patient_id
  LEFT JOIN hms.patient_transfers pt ON pt.id=r.patient_transfer_id
  LEFT JOIN hms.staff st ON st.id=d.dispatch_staff_id
  LEFT JOIN LATERAL (SELECT h.id,h.acknowledgement,h.received_by FROM hms.ambulance_handovers h WHERE h.ambulance_transport_id=t.id ORDER BY h.handover_datetime DESC,h.id DESC LIMIT 1) latest_handover ON true
`;

export async function listTrips(auth: AuthContext, params: URLSearchParams): Promise<Page<DbRow>> {
  const facilityId = uuid(params.get('facilityId'), 'facilityId')!;
  const { limit, offset, page } = parseLimitOffset(params);
  const status = params.get('status');
  if (status && status.length > 40) throw new ValidationError('status must be 40 characters or fewer.');
  const filter = `f.organization_id=$1::uuid AND r.facility_id=$2::uuid AND ($3::text IS NULL OR t.status=$3)`;
  const [rows,total] = await Promise.all([
    query<DbRow>(`${tripSelect} WHERE ${filter} ORDER BY t.created_at DESC,t.id DESC LIMIT $4 OFFSET $5`, [auth.organizationId,facilityId,status,limit,offset]),
    query<{count:number}>(`SELECT count(*)::int AS count FROM hms.ambulance_transports t JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.facilities f ON f.id=r.facility_id WHERE ${filter}`, [auth.organizationId,facilityId,status]),
  ]);
  return { data: rows.rows, meta: { total: total.rows[0]?.count ?? 0,page,limit,totalPages: Math.ceil((total.rows[0]?.count ?? 0)/limit) } };
}

export async function getTrip(organizationId: string, tripId: string) {
  if (!isUuid(tripId)) throw new ValidationError('Trip ID must be a valid UUID.');
  const result = await query<DbRow>(`${tripSelect} WHERE f.organization_id=$1::uuid AND t.id=$2::uuid`, [organizationId,tripId]);
  if (!result.rows[0]) throw new NotFoundError('Transport trip was not found in this organization.');
  return result.rows[0];
}

export async function updateTrip(scope: Scope, tripId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  const action = text(body.action, 'action', 40)!;
  const expected = expectedVersion(body.expectedVersion);
  const noteFields = ['distanceKm','travelNotes','clinicalConditionAtDeparture','clinicalConditionAtArrival','complications'];
  if (Object.keys(body).some((keyName) => keyName !== 'action' && keyName !== 'expectedVersion' && !noteFields.includes(keyName))) throw new ValidationError('The trip action contains unsupported fields.');
  const distance = body.distanceKm === undefined ? null : Number(body.distanceKm);
  if (body.distanceKm !== undefined && (!Number.isFinite(distance) || distance! < 0 || distance! > 1_000_000)) throw new ValidationError('distanceKm must be a non-negative number.');
  const notes = {
    distanceKm: distance,
    travelNotes: nullableText(body.travelNotes,'travelNotes',5000),
    clinicalConditionAtDeparture: nullableText(body.clinicalConditionAtDeparture,'clinicalConditionAtDeparture',5000),
    clinicalConditionAtArrival: nullableText(body.clinicalConditionAtArrival,'clinicalConditionAtArrival',5000),
    complications: nullableText(body.complications,'complications',5000),
  };
  return mutate(scope, facilityId, key, `ambulance_trip.${action}`, { tripId, body }, 'ambulance_transport', async (client) => {
    const identity = await client.query<{ dispatch_id: string; request_id: string; ambulance_id: string; patient_transfer_id: string | null }>(`
      SELECT d.id AS dispatch_id,r.id AS request_id,d.ambulance_id,r.patient_transfer_id
      FROM hms.ambulance_transports t JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
      JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.facilities f ON f.id=r.facility_id
      WHERE t.id=$1::uuid AND r.facility_id=$2::uuid AND f.organization_id=$3::uuid
    `, [tripId,facilityId,scope.organizationId]);
    const ids = identity.rows[0];
    if (!ids) throw new NotFoundError('Transport trip was not found in this organization.');
    const requestResult = await client.query<{ status: string; version: number }>(`SELECT status,version FROM hms.ambulance_requests WHERE id=$1::uuid AND facility_id=$2::uuid FOR UPDATE`, [ids.request_id,facilityId]);
    const vehicleResult = await client.query<{ status: string; is_active: boolean }>(`SELECT status,is_active FROM hms.ambulances WHERE id=$1::uuid AND facility_id=$2::uuid FOR UPDATE`, [ids.ambulance_id,facilityId]);
    const dispatchResult = await client.query<{ status: string; version: number }>(`SELECT status,version FROM hms.ambulance_dispatches WHERE id=$1::uuid AND ambulance_request_id=$2::uuid FOR UPDATE`, [ids.dispatch_id,ids.request_id]);
    const selected = await client.query<DbRow>(`SELECT * FROM hms.ambulance_transports WHERE id=$1::uuid AND ambulance_dispatch_id=$2::uuid FOR UPDATE`, [tripId,ids.dispatch_id]);
    const trip = selected.rows[0];
    if (!trip) throw new NotFoundError('Transport trip was not found in this organization.');
    assertVersion(trip.version, expected, 'Transport trip');
    const next = transitionTrip(String(trip.status), action);
    if (!next.ok) {
      if (next.reason === 'unsupported_action') throw new ValidationError('Unsupported transport action.');
      throw new ConflictError(`Cannot perform '${action}' while the trip is '${String(trip.status)}'; expected '${next.expected}'.`);
    }
    const requestStatus = requestResult.rows[0]?.status;
    const dispatchStatus = dispatchResult.rows[0]?.status;
    if (!requestStatus || !dispatchStatus || !['assigned','in_progress'].includes(requestStatus) || !['assigned','dispatched'].includes(dispatchStatus)) throw new ConflictError('The dispatch is no longer active. Refresh before continuing.');
    if (action === 'start' && (requestStatus !== 'assigned' || dispatchStatus !== 'assigned' || vehicleResult.rows[0]?.status !== 'dispatched' || vehicleResult.rows[0]?.is_active !== true)) throw new ConflictError('The assigned ambulance or request is no longer ready to depart.');
    if (action === 'start') {
      const failedLatestCheck = await client.query<{ passed: boolean | null }>(`
        SELECT c.passed FROM hms.ambulance_checks c
        JOIN hms.ambulance_dispatches d ON d.ambulance_id=c.ambulance_id
        WHERE d.id=$1::uuid AND c.check_datetime>=d.created_at
        ORDER BY c.check_datetime DESC,c.id DESC LIMIT 1
      `, [ids.dispatch_id]);
      if (failedLatestCheck.rows[0]?.passed === false) throw new ConflictError('The latest ambulance check failed. Record a passing check before starting this trip.');
    }
    if (action === 'complete' && requiresReceiverAcknowledgement()) {
      const handover = await client.query<{ acknowledgement: boolean }>(`SELECT acknowledgement FROM hms.ambulance_handovers WHERE ambulance_transport_id=$1::uuid ORDER BY handover_datetime DESC,id DESC LIMIT 1`, [tripId]);
      if (!handover.rows[0]?.acknowledgement) throw new ConflictError('The latest receiving staff handover must be acknowledged before this trip can be completed.');
    }
    await assertLinkedPatientTransferStatus(client, scope, ids.patient_transfer_id, action);
    const updatedTrip = await client.query<{ version: number }>(`
      UPDATE hms.ambulance_transports SET status=$2,${next.timestamp}=now(),distance_km=coalesce($3,distance_km),travel_notes=coalesce($4,travel_notes),clinical_condition_at_departure=coalesce($5,clinical_condition_at_departure),clinical_condition_at_arrival=coalesce($6,clinical_condition_at_arrival),complications=coalesce($7,complications),version=version+1,updated_at=now()
      WHERE id=$1::uuid AND version=$8 RETURNING version
    `, [tripId,next.status,notes.distanceKm,notes.travelNotes,notes.clinicalConditionAtDeparture,notes.clinicalConditionAtArrival,notes.complications,expected]);
    if (!updatedTrip.rows[0]) throw new ConflictError('Transport trip version is stale. Reload the trip and retry.');
    if (action === 'start') {
      await client.query(`UPDATE hms.ambulance_dispatches SET status='dispatched',dispatched_at=now(),accepted_at=coalesce(accepted_at,now()),version=version+1 WHERE id=$1::uuid`, [ids.dispatch_id]);
      await client.query(`UPDATE hms.ambulance_requests SET status='in_progress',version=version+1,updated_at=now() WHERE id=$1::uuid`, [ids.request_id]);
    } else if (action === 'complete') {
      await client.query(`UPDATE hms.ambulance_dispatches SET status='completed',version=version+1 WHERE id=$1::uuid`, [ids.dispatch_id]);
      await client.query(`UPDATE hms.ambulance_requests SET status='completed',version=version+1,updated_at=now() WHERE id=$1::uuid`, [ids.request_id]);
      await releaseVehicleAfterDispatch(client, ids.ambulance_id, facilityId, ids.dispatch_id);
    }
    return { id: tripId, resourceType: 'ambulance_transport', status: next.status, version: updatedTrip.rows[0].version, previousVersion: expected };
  });
}

export async function listHandovers(auth: AuthContext, tripId: string) {
  if (!isUuid(tripId)) throw new ValidationError('Trip ID must be a valid UUID.');
  const result = await query<DbRow>(`
    SELECT h.id,h.ambulance_transport_id AS "tripId",h.patient_id AS "patientId",
      h.handover_datetime AS "handoverDatetime",h.handed_over_by AS "handedOverBy",
      h.received_by AS "receivedBy",h.receiving_department_id AS "receivingDepartmentId",
      h.receiving_facility_id AS "receivingFacilityId",h.clinical_summary AS "clinicalSummary",
      h.condition,h.vital_summary AS "vitalSummary",h.medications_given AS "medicationsGiven",
      h.interventions,h.devices_transferred AS "devicesTransferred",h.pending_actions AS "pendingActions",
      h.documents_transferred AS "documentsTransferred",h.acknowledgement,h.version,h.notes,h.created_at AS "createdAt"
    FROM hms.ambulance_handovers h
    JOIN hms.ambulance_transports t ON t.id=h.ambulance_transport_id
    JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
    JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id
    JOIN hms.facilities f ON f.id=r.facility_id
    WHERE t.id=$1::uuid AND f.organization_id=$2::uuid
    ORDER BY h.handover_datetime DESC,h.id DESC
  `, [tripId, auth.organizationId]);
  return result.rows;
}

export async function createHandover(scope: Scope, tripId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  const supported = new Set(['expectedTripVersion','receivingDepartmentId','receivingFacilityId','clinicalSummary','condition','vitalSummary','medicationsGiven','interventions','devicesTransferred','pendingActions','documentsTransferred','notes']);
  if (Object.keys(body).some((field) => !supported.has(field))) throw new ValidationError('The ambulance handover contains unsupported fields.');
  const expectedTrip = expectedVersion(body.expectedTripVersion, 'expectedTripVersion');
  const receivingDepartmentId = uuid(body.receivingDepartmentId, 'receivingDepartmentId', true);
  const receivingFacilityId = uuid(body.receivingFacilityId, 'receivingFacilityId', true);
  const values = {
    clinicalSummary: nullableText(body.clinicalSummary, 'clinicalSummary', 5000),
    condition: nullableText(body.condition, 'condition', 2000),
    vitalSummary: nullableText(body.vitalSummary, 'vitalSummary', 2000),
    medicationsGiven: nullableText(body.medicationsGiven, 'medicationsGiven', 5000),
    interventions: nullableText(body.interventions, 'interventions', 5000),
    devicesTransferred: nullableText(body.devicesTransferred, 'devicesTransferred', 2000),
    pendingActions: nullableText(body.pendingActions, 'pendingActions', 5000),
    documentsTransferred: nullableText(body.documentsTransferred, 'documentsTransferred', 2000),
    notes: nullableText(body.notes, 'notes', 5000),
  };
  return mutate(scope, facilityId, key, 'ambulance_handover.create', { tripId, body }, 'ambulance_handover', async (client, actor) => {
    const selected = await client.query<DbRow>(`
      SELECT t.id,t.patient_id,t.status,t.version,r.patient_transfer_id
      FROM hms.ambulance_transports t JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
      JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.facilities f ON f.id=r.facility_id
      WHERE t.id=$1::uuid AND r.facility_id=$2::uuid AND f.organization_id=$3::uuid
      FOR UPDATE OF t
    `, [tripId, facilityId, scope.organizationId]);
    const trip = selected.rows[0];
    if (!trip) throw new NotFoundError('Transport trip was not found in this organization.');
    assertVersion(trip.version, expectedTrip, 'Transport trip');
    if (trip.status !== 'arrived') throw new ConflictError('A handover can be recorded after the trip arrives at its destination.');
    let receiverFacilityId = receivingFacilityId;
    if (receivingDepartmentId) {
      const department = await client.query<{ facility_id: string }>(`
        SELECT d.facility_id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id
        WHERE d.id=$1::uuid AND f.organization_id=$2::uuid
      `, [receivingDepartmentId, scope.organizationId]);
      if (!department.rows[0]) throw new ValidationError('receivingDepartmentId must identify a department in this organization.');
      if (receiverFacilityId && receiverFacilityId !== department.rows[0].facility_id) throw new ValidationError('receivingDepartmentId must belong to receivingFacilityId.');
      receiverFacilityId = department.rows[0].facility_id;
    }
    if (receiverFacilityId) await assertFacility(client, scope.organizationId, receiverFacilityId);
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO hms.ambulance_handovers(
        ambulance_transport_id,patient_id,handed_over_by,receiving_department_id,receiving_facility_id,
        clinical_summary,condition,vital_summary,medications_given,interventions,devices_transferred,
        pending_actions,documents_transferred,acknowledgement,notes
      ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8,$9,$10,$11,$12,$13,false,$14)
      RETURNING id
    `, [tripId, trip.patient_id ?? null, actor.staffId, receivingDepartmentId, receiverFacilityId,
      values.clinicalSummary, values.condition, values.vitalSummary, values.medicationsGiven, values.interventions,
      values.devicesTransferred, values.pendingActions, values.documentsTransferred, values.notes]);
    const updatedTrip = await client.query<{ version: number }>(`
      UPDATE hms.ambulance_transports SET patient_handover_at=now(),version=version+1,updated_at=now()
      WHERE id=$1::uuid AND version=$2 RETURNING version
    `, [tripId, expectedTrip]);
    if (!updatedTrip.rows[0]) throw new ConflictError('Transport trip version is stale. Reload the trip and retry.');
    return { id: inserted.rows[0].id, resourceType: 'ambulance_handover', status: 'awaiting_acknowledgement', relatedId: tripId, version: 1, previousVersion: undefined };
  });
}

export async function acknowledgeHandover(scope: Scope, tripId: string, handoverId: string, facilityId: string, key: string, raw: unknown) {
  if (!isUuid(tripId) || !isUuid(handoverId)) throw new ValidationError('Trip and handover IDs must be valid UUIDs.');
  const body = object(raw);
  if (Object.keys(body).some((field) => field !== 'expectedVersion')) throw new ValidationError('Handover acknowledgement accepts only expectedVersion.');
  const expected = expectedVersion(body.expectedVersion);
  return mutate(scope, facilityId, key, 'ambulance_handover.acknowledge', { tripId, handoverId, body }, 'ambulance_handover', async (client, actor) => {
    const selected = await client.query<DbRow>(`
      SELECT h.id,h.acknowledgement,h.version FROM hms.ambulance_handovers h
      JOIN hms.ambulance_transports t ON t.id=h.ambulance_transport_id
      JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
      JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id
      JOIN hms.facilities f ON f.id=r.facility_id
      WHERE t.id=$1::uuid AND h.id=$2::uuid AND r.facility_id=$3::uuid AND f.organization_id=$4::uuid
      FOR UPDATE OF h
    `, [tripId, handoverId, facilityId, scope.organizationId]);
    const handover = selected.rows[0];
    if (!handover) throw new NotFoundError('Ambulance handover was not found in this organization.');
    assertVersion(handover.version, expected, 'Ambulance handover');
    if (handover.acknowledgement) throw new ConflictError('This ambulance handover has already been acknowledged.');
    const updated = await client.query<{ version: number }>(`
      UPDATE hms.ambulance_handovers SET received_by=$2::uuid,acknowledgement=true,version=version+1
      WHERE id=$1::uuid AND version=$3 RETURNING version
    `, [handoverId, actor.staffId, expected]);
    if (!updated.rows[0]) throw new ConflictError('Ambulance handover version is stale. Reload the record and retry.');
    return { id: handoverId, resourceType: 'ambulance_handover', status: 'acknowledged', version: updated.rows[0].version, previousVersion: expected };
  });
}

export async function listCrew(auth: AuthContext, ambulanceId: string) {
  if (!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const result = await query<DbRow>(`
    SELECT c.id,c.version,c.ambulance_id AS "ambulanceId",c.staff_id AS "staffId",c.role,c.assigned_from AS "assignedFrom",
      c.assigned_until AS "assignedUntil",c.is_lead AS "isLead",c.notes,
      coalesce(nullif(btrim(s.display_name),''),nullif(btrim(concat_ws(' ',s.first_name,s.last_name)),'')) AS "staffName",
      s.employee_number AS "employeeNumber",s.phone AS "phone",s.professional_title AS "title",
      s.license_number AS "licenseNumber",s.license_expiry_date AS "licenseExpiryDate",
      (c.assigned_until IS NULL OR c.assigned_until > now()) AS "onDuty"
    FROM hms.ambulance_crew_assignments c JOIN hms.staff s ON s.id=c.staff_id
    JOIN hms.ambulances a ON a.id=c.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id
    WHERE a.id=$1::uuid AND f.organization_id=$2::uuid ORDER BY c.assigned_until NULLS FIRST,c.is_lead DESC,c.assigned_from DESC
  `, [ambulanceId,auth.organizationId]);
  return result.rows;
}

export async function assignCrew(scope: Scope, ambulanceId: string, facilityId: string, key: string, raw: unknown) {
  const body=object(raw);
  if(Object.keys(body).some((field)=>!['expectedVersion','staffId','role','isLead','notes'].includes(field))) throw new ValidationError('The crew assignment contains unsupported fields.');
  const expected=expectedVersion(body.expectedVersion);
  const staffId=uuid(body.staffId,'staffId')!;
  const role=text(body.role,'role',60)!;
  const isLead=bool(body.isLead,'isLead',false);
  const notes=nullableText(body.notes,'notes',2000);
  return mutate(scope,facilityId,key,'ambulance_crew.assign',{ambulanceId,body},'ambulance_crew_assignment',async(client)=>{
    const ambulance=await client.query<{version:number}>(`SELECT a.version FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF a`,[ambulanceId,facilityId,scope.organizationId]);
    if(!ambulance.rowCount) throw new NotFoundError('Ambulance was not found in this organization.');
    assertVersion(ambulance.rows[0].version,expected,'Ambulance');
    const staff=await client.query(`SELECT 1 FROM hms.staff s WHERE s.id=$1::uuid AND s.organization_id=$2::uuid AND s.employment_status='active' AND (s.termination_date IS NULL OR s.termination_date>current_date) AND EXISTS(SELECT 1 FROM hms.staff_department_assignments da JOIN hms.departments d ON d.id=da.department_id WHERE da.staff_id=s.id AND da.active=true AND (da.starts_at IS NULL OR da.starts_at<=now()) AND (da.ends_at IS NULL OR da.ends_at>=now()) AND d.facility_id=$3::uuid)`,[staffId,scope.organizationId,facilityId]);
    if(!staff.rowCount) throw new ValidationError('staffId must identify active staff assigned to a department in this facility.');
    const existing=await client.query(`SELECT 1 FROM hms.ambulance_crew_assignments WHERE ambulance_id=$1::uuid AND staff_id=$2::uuid AND assigned_until IS NULL`,[ambulanceId,staffId]);
    if(existing.rowCount) throw new ConflictError('This staff member is already assigned to the ambulance.');
    if(isLead) await client.query(`UPDATE hms.ambulance_crew_assignments SET is_lead=false,version=version+1 WHERE ambulance_id=$1::uuid AND assigned_until IS NULL AND is_lead=true`,[ambulanceId]);
    const result=await client.query<{id:string}>(`INSERT INTO hms.ambulance_crew_assignments(ambulance_id,staff_id,role,is_lead,notes) VALUES($1::uuid,$2::uuid,$3,$4,$5) RETURNING id`,[ambulanceId,staffId,role,isLead,notes]);
    const updated=await client.query<{version:number}>(`UPDATE hms.ambulances SET version=version+1,updated_at=now() WHERE id=$1::uuid AND version=$2 RETURNING version`,[ambulanceId,expected]);
    if(!updated.rows[0]) throw new ConflictError('Ambulance version is stale. Reload the record and retry.');
    return {id:result.rows[0].id,resourceType:'ambulance_crew_assignment',status:'active',relatedId:ambulanceId,version:1,previousVersion:expected};
  });
}

export async function endCrewAssignment(scope: Scope, assignmentId: string, facilityId: string, key: string, raw: unknown) {
  const body=object(raw);
  if(Object.keys(body).some((field)=>!['expectedVersion','ambulanceExpectedVersion'].includes(field))) throw new ValidationError('Ending a crew assignment accepts only its and the ambulance expectedVersion.');
  const expected=expectedVersion(body.expectedVersion);
  const ambulanceExpected=expectedVersion(body.ambulanceExpectedVersion,'ambulanceExpectedVersion');
  return mutate(scope,facilityId,key,'ambulance_crew.end',{assignmentId,body},'ambulance_crew_assignment',async(client)=>{
    const ambulance=await client.query<{ambulance_id:string;version:number}>(`SELECT a.id AS ambulance_id,a.version FROM hms.ambulance_crew_assignments c JOIN hms.ambulances a ON a.id=c.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id WHERE c.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF a`,[assignmentId,facilityId,scope.organizationId]);
    if(!ambulance.rows[0]) throw new NotFoundError('Crew assignment was not found in this organization.');
    assertVersion(ambulance.rows[0].version,ambulanceExpected,'Ambulance');
    const result=await client.query<{id:string;assigned_until:string|null;version:number}>(`SELECT c.id,c.assigned_until,c.version FROM hms.ambulance_crew_assignments c WHERE c.id=$1::uuid FOR UPDATE`,[assignmentId]);
    if(!result.rows[0]) throw new NotFoundError('Crew assignment was not found in this organization.');
    assertVersion(result.rows[0].version,expected,'Crew assignment');
    if(result.rows[0].assigned_until) throw new ConflictError('The crew assignment has already ended.');
    const updated=await client.query<{version:number}>(`UPDATE hms.ambulance_crew_assignments SET assigned_until=now(),is_lead=false,version=version+1 WHERE id=$1::uuid AND version=$2 RETURNING version`,[assignmentId,expected]);
    await client.query(`UPDATE hms.ambulances SET version=version+1,updated_at=now() WHERE id=$1::uuid AND version=$2`,[ambulance.rows[0].ambulance_id,ambulanceExpected]);
    if(!updated.rows[0]) throw new ConflictError('Crew assignment version is stale. Reload the record and retry.');
    return {id:assignmentId,resourceType:'ambulance_crew_assignment',status:'ended',relatedId:ambulance.rows[0].ambulance_id,version:updated.rows[0].version,previousVersion:expected};
  });
}

export async function recordCheck(scope: Scope, ambulanceId: string, facilityId: string, key: string, raw: unknown) {
  const body=object(raw);
  const supported = new Set(['expectedVersion','checkType','fuelStatus','tiresStatus','lightsStatus','brakesStatus','oxygenStatus','medicalEquipmentStatus','communicationStatus','cleanlinessStatus','overallStatus','passed','problemsFound','correctiveAction','notes']);
  if(Object.keys(body).some((field)=>!supported.has(field))) throw new ValidationError('The ambulance check contains unsupported fields.');
  const expected = expectedVersion(body.expectedVersion);
  const checkType=text(body.checkType,'checkType',50)!;
  const statusNames=['fuelStatus','tiresStatus','lightsStatus','brakesStatus','oxygenStatus','medicalEquipmentStatus','communicationStatus','cleanlinessStatus'];
  const statuses=statusNames.map((name)=>nullableText(body[name],name,50));
  const overallStatus=nullableText(body.overallStatus,'overallStatus',40);
  const passed=body.passed === undefined ? null : bool(body.passed,'passed');
  const problemsFound=nullableText(body.problemsFound,'problemsFound',5000);
  const correctiveAction=nullableText(body.correctiveAction,'correctiveAction',5000);
  const notes=nullableText(body.notes,'notes',5000);
  return mutate(scope,facilityId,key,'ambulance_check.create',{ambulanceId,body},'ambulance_check',async(client,actor)=>{
    const ambulance=await client.query<{id:string;version:number;status:string}>(`SELECT a.id,a.version,a.status FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid FOR UPDATE OF a`,[ambulanceId,facilityId,scope.organizationId]);
    if(!ambulance.rows[0]) throw new NotFoundError('Ambulance was not found in this organization.');
    assertVersion(ambulance.rows[0].version,expected,'Ambulance');
    const result=await client.query<{id:string}>(`
      INSERT INTO hms.ambulance_checks(ambulance_id,performed_by,check_type,fuel_status,tires_status,lights_status,brakes_status,oxygen_status,medical_equipment_status,communication_status,cleanliness_status,overall_status,problems_found,corrective_action,passed,notes)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id
    `,[ambulanceId,actor.staffId,checkType,statuses[0],statuses[1],statuses[2],statuses[3],statuses[4],statuses[5],statuses[6],statuses[7],overallStatus,problemsFound,correctiveAction,passed,notes]);
    const updated=await client.query<{version:number;status:string}>(`
      UPDATE hms.ambulances
      SET status=CASE WHEN status='dispatched' THEN status WHEN $2::boolean=false THEN 'maintenance' ELSE status END,
          version=version+1,updated_at=now()
      WHERE id=$1::uuid AND facility_id=$3::uuid AND version=$4
      RETURNING version,status
    `,[ambulanceId,passed,facilityId,expected]);
    if(!updated.rows[0]) throw new ConflictError('Ambulance version is stale. Reload the record and retry.');
    return {id:result.rows[0].id,resourceType:'ambulance_check',status:passed===false?'failed':'recorded',version:updated.rows[0].version,previousVersion:expected};
  });
}

export async function listChecks(auth: AuthContext, ambulanceId: string, params: URLSearchParams) {
  if(!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const {limit,offset,page}=parseLimitOffset(params);
  const result=await query<DbRow>(`
    SELECT c.id,c.ambulance_id AS "ambulanceId",c.check_datetime AS "checkDatetime",c.check_type AS "checkType",
      c.performed_by AS "performedBy",c.fuel_status AS "fuelStatus",c.tires_status AS "tiresStatus",c.lights_status AS "lightsStatus",
      c.brakes_status AS "brakesStatus",c.oxygen_status AS "oxygenStatus",c.medical_equipment_status AS "medicalEquipmentStatus",
      c.communication_status AS "communicationStatus",c.cleanliness_status AS "cleanlinessStatus",c.overall_status AS "overallStatus",
      c.problems_found AS "problemsFound",c.corrective_action AS "correctiveAction",c.passed,c.notes,c.created_at AS "createdAt"
    FROM hms.ambulance_checks c JOIN hms.ambulances a ON a.id=c.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id
    WHERE f.organization_id=$1::uuid AND a.id=$2::uuid ORDER BY c.check_datetime DESC,c.id DESC LIMIT $3 OFFSET $4
  `,[auth.organizationId,ambulanceId,limit,offset]);
  const count=await query<{count:number}>(`SELECT count(*)::int AS count FROM hms.ambulance_checks c JOIN hms.ambulances a ON a.id=c.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id WHERE f.organization_id=$1::uuid AND a.id=$2::uuid`,[auth.organizationId,ambulanceId]);
  return {data:result.rows,meta:{total:count.rows[0]?.count??0,page,limit,totalPages:Math.ceil((count.rows[0]?.count??0)/limit)}};
}

export async function listDispatches(auth: AuthContext, params: URLSearchParams): Promise<Page<DbRow>> {
  const facilityId=uuid(params.get('facilityId'),'facilityId')!;
  const {limit,offset,page}=parseLimitOffset(params);
  const status=params.get('status');
  if(status&&status.length>40) throw new ValidationError('status must be 40 characters or fewer.');
  const filter=`f.organization_id=$1::uuid AND r.facility_id=$2::uuid AND ($3::text IS NULL OR d.status=$3)`;
  const base=`SELECT d.id,d.version,d.ambulance_request_id AS "requestId",d.ambulance_id AS "ambulanceId",d.dispatch_number AS "dispatchNumber",d.dispatched_at AS "dispatchedAt",d.dispatch_staff_id AS "dispatchStaffId",d.accepted_at AS "acceptedAt",d.crew_notes AS "crewNotes",d.status,d.created_at AS "createdAt",r.request_number AS "requestNumber",r.priority,r.status AS "requestStatus",a.ambulance_code AS "ambulanceCode",t.id AS "tripId",t.status AS "tripStatus",p.medical_record_number AS "medicalRecordNumber",coalesce(nullif(btrim(p.preferred_name),''),nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),'')) AS "patientName" FROM hms.ambulance_dispatches d JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.ambulances a ON a.id=d.ambulance_id JOIN hms.facilities f ON f.id=r.facility_id LEFT JOIN hms.patients p ON p.id=r.patient_id LEFT JOIN LATERAL(SELECT x.id,x.status FROM hms.ambulance_transports x WHERE x.ambulance_dispatch_id=d.id ORDER BY x.created_at DESC LIMIT 1)t ON true WHERE ${filter}`;
  const [rows,total]=await Promise.all([
    query<DbRow>(`${base} ORDER BY d.created_at DESC,d.id DESC LIMIT $4 OFFSET $5`,[auth.organizationId,facilityId,status,limit,offset]),
    query<{count:number}>(`SELECT count(*)::int AS count FROM hms.ambulance_dispatches d JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.facilities f ON f.id=r.facility_id WHERE ${filter}`,[auth.organizationId,facilityId,status]),
  ]);
  return {data:rows.rows,meta:{total:total.rows[0]?.count??0,page,limit,totalPages:Math.ceil((total.rows[0]?.count??0)/limit)}};
}

export function validateFacilityId(value: unknown) { return uuid(value,'facilityId')!; }
export function validateResourceId(value: unknown, name: string) { return uuid(value,name)!; }
export function validateText(value: unknown, name: string, max: number) { return text(value,name,max)!; }

// ---- Fuel / trip log and equipment (backlog 2026-11-21 item 8) ------------------------------
export async function listUsage(auth: AuthContext, ambulanceId: string, params: URLSearchParams) {
  if (!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const { limit, offset, page } = parseLimitOffset(params);
  const result = await query<DbRow>(`
    SELECT l.id,l.recorded_at AS "recordedAt",l.odometer_km::float8 AS "odometerKm",l.fuel_added::float8 AS "fuelAdded",l.fuel_unit AS "fuelUnit",
      l.reason,l.notes,coalesce(nullif(btrim(s.display_name),''),nullif(btrim(concat_ws(' ',s.first_name,s.last_name)),'')) AS "recordedByName",
      count(*) OVER()::int AS "totalCount"
    FROM hms.ambulance_usage_logs l JOIN hms.ambulances a ON a.id=l.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id
    LEFT JOIN hms.staff s ON s.user_id=l.recorded_by AND s.organization_id=f.organization_id
    WHERE a.id=$1::uuid AND f.organization_id=$2::uuid ORDER BY l.recorded_at DESC,l.id DESC LIMIT $3 OFFSET $4
  `, [ambulanceId, auth.organizationId, limit, offset]);
  const total = Number(result.rows[0]?.totalCount ?? 0);
  return { data: result.rows.map(({ totalCount: _total, ...row }) => row), meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
}

export async function recordUsage(scope: Scope, ambulanceId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  if (Object.keys(body).some((field) => !['odometerKm','fuelAdded','fuelUnit','reason','notes'].includes(field))) throw new ValidationError('The fuel / trip log entry contains unsupported fields.');
  const number = (value: unknown, name: string, max: number) => {
    if (value === undefined || value === null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new ValidationError(`${name} must be a number from 0 to ${max}.`);
    return n;
  };
  const odometerKm = number(body.odometerKm, 'odometerKm', 5_000_000);
  const fuelAdded = number(body.fuelAdded, 'fuelAdded', 1000);
  if (odometerKm === null && fuelAdded === null) throw new ValidationError('Enter the odometer reading, the fuel added, or both.');
  const fuelUnit = fuelAdded === null ? null : (nullableText(body.fuelUnit, 'fuelUnit', 10) ?? 'litres');
  if (fuelUnit && !['litres', 'gallons'].includes(fuelUnit)) throw new ValidationError('fuelUnit must be litres or gallons.');
  const reason = nullableText(body.reason, 'reason', 200);
  const notes = nullableText(body.notes, 'notes', 2000);
  return mutate(scope, facilityId, key, 'ambulance_usage.create', { ambulanceId, body }, 'ambulance_usage_log', async (client, actor) => {
    const ambulance = await client.query(`SELECT 1 FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid`, [ambulanceId, facilityId, scope.organizationId]);
    if (!ambulance.rowCount) throw new NotFoundError('Ambulance was not found in this organization.');
    if (odometerKm !== null) {
      const last = await client.query<{ odometer_km: string }>(`SELECT odometer_km FROM hms.ambulance_usage_logs WHERE ambulance_id=$1::uuid AND odometer_km IS NOT NULL ORDER BY recorded_at DESC LIMIT 1`, [ambulanceId]);
      if (last.rows[0] && odometerKm < Number(last.rows[0].odometer_km)) throw new ValidationError(`The odometer cannot go down: the last reading was ${Number(last.rows[0].odometer_km)} km.`);
    }
    const result = await client.query<{ id: string }>(`INSERT INTO hms.ambulance_usage_logs(ambulance_id,odometer_km,fuel_added,fuel_unit,recorded_by,reason,notes) VALUES($1::uuid,$2,$3,$4,$5::uuid,$6,$7) RETURNING id`,
      [ambulanceId, odometerKm, fuelAdded, fuelUnit, actor.appUserId, reason, notes]);
    return { id: result.rows[0].id, resourceType: 'ambulance_usage_log', status: 'recorded' };
  });
}

export async function listEquipment(auth: AuthContext, ambulanceId: string) {
  if (!isUuid(ambulanceId)) throw new ValidationError('Ambulance ID must be a valid UUID.');
  const result = await query<DbRow>(`
    SELECT e.id,e.equipment_name AS "name",e.equipment_code AS "code",e.quantity,e.condition_status AS "condition",
      e.last_checked_at AS "lastCheckedAt",e.next_check_at AS "nextCheckAt",e.notes,e.asset_id AS "assetId"
    FROM hms.ambulance_equipment e JOIN hms.ambulances a ON a.id=e.ambulance_id JOIN hms.facilities f ON f.id=a.facility_id
    WHERE a.id=$1::uuid AND f.organization_id=$2::uuid ORDER BY e.equipment_name,e.id
  `, [ambulanceId, auth.organizationId]);
  return result.rows;
}

const EQUIPMENT_CONDITIONS = ['working', 'needs_service', 'broken', 'missing', 'removed'];
export async function saveEquipment(scope: Scope, ambulanceId: string, facilityId: string, key: string, raw: unknown) {
  const body = object(raw);
  if (Object.keys(body).some((field) => !['equipmentId','name','code','quantity','condition','nextCheckAt','notes','checkedNow'].includes(field))) throw new ValidationError('The equipment entry contains unsupported fields.');
  const equipmentId = uuid(body.equipmentId, 'equipmentId', true);
  const name = equipmentId ? nullableText(body.name, 'name', 160) : text(body.name, 'name', 160);
  const code = nullableText(body.code, 'code', 60);
  const quantity = body.quantity === undefined || body.quantity === null || body.quantity === '' ? null : Number(body.quantity);
  if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000)) throw new ValidationError('quantity must be a whole number from 1 to 1000.');
  const condition = nullableText(body.condition, 'condition', 30);
  if (condition && !EQUIPMENT_CONDITIONS.includes(condition)) throw new ValidationError(`condition must be one of: ${EQUIPMENT_CONDITIONS.join(', ')}.`);
  const nextCheckAt = body.nextCheckAt ? new Date(String(body.nextCheckAt)) : null;
  if (nextCheckAt && Number.isNaN(nextCheckAt.valueOf())) throw new ValidationError('nextCheckAt must be a valid date.');
  const notes = nullableText(body.notes, 'notes', 2000);
  const checkedNow = body.checkedNow === undefined ? false : bool(body.checkedNow, 'checkedNow');
  return mutate(scope, facilityId, key, equipmentId ? 'ambulance_equipment.update' : 'ambulance_equipment.create', { ambulanceId, body }, 'ambulance_equipment', async (client, actor) => {
    const ambulance = await client.query(`SELECT 1 FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND f.organization_id=$3::uuid`, [ambulanceId, facilityId, scope.organizationId]);
    if (!ambulance.rowCount) throw new NotFoundError('Ambulance was not found in this organization.');
    if (!equipmentId) {
      const inserted = await client.query<{ id: string }>(`INSERT INTO hms.ambulance_equipment(ambulance_id,equipment_name,equipment_code,quantity,condition_status,last_checked_at,next_check_at,checked_by,notes)
        VALUES($1::uuid,$2,$3,coalesce($4,1),coalesce($5,'working'),now(),$6,$7::uuid,$8) RETURNING id`, [ambulanceId, name, code, quantity, condition, nextCheckAt, actor.staffId, notes]);
      return { id: inserted.rows[0].id, resourceType: 'ambulance_equipment', status: condition ?? 'working' };
    }
    const updated = await client.query<{ id: string; condition_status: string }>(`UPDATE hms.ambulance_equipment SET
        equipment_name=coalesce($3,equipment_name),equipment_code=coalesce($4,equipment_code),quantity=coalesce($5,quantity),
        condition_status=coalesce($6,condition_status),next_check_at=coalesce($7,next_check_at),notes=coalesce($8,notes),
        last_checked_at=CASE WHEN $9::boolean THEN now() ELSE last_checked_at END,checked_by=CASE WHEN $9::boolean THEN $10::uuid ELSE checked_by END
      WHERE id=$1::uuid AND ambulance_id=$2::uuid RETURNING id,condition_status`, [equipmentId, ambulanceId, name, code, quantity, condition, nextCheckAt, notes, checkedNow, actor.staffId]);
    if (!updated.rows[0]) throw new NotFoundError('Equipment was not found on this ambulance.');
    return { id: updated.rows[0].id, resourceType: 'ambulance_equipment', status: updated.rows[0].condition_status };
  });
}

// ---- Patient app (backlog 2026-11-21 item 8): request an ambulance and follow it -------------
export type PatientAppIdentity = { appUserId: string; patientId: string; organizationId: string };

/** The facility that runs ambulances: the one with the most active vehicles, else the first active facility. */
async function ambulanceFacility(client: PoolClient, organizationId: string) {
  const result = await client.query<{ id: string }>(`
    SELECT f.id FROM hms.facilities f LEFT JOIN hms.ambulances a ON a.facility_id=f.id AND a.is_active
    WHERE f.organization_id=$1::uuid AND f.active GROUP BY f.id ORDER BY count(a.id) DESC, f.id LIMIT 1`, [organizationId]);
  if (!result.rows[0]) throw new NotFoundError('No hospital facility is available to receive the request.');
  return result.rows[0].id;
}

export async function createPatientAppRequest(identity: PatientAppIdentity, key: string, raw: unknown) {
  const body = object(raw);
  if (Object.keys(body).some((field) => !['reason','pickupLocation','pickupLatitude','pickupLongitude','callerPhone','priority','notes'].includes(field))) throw new ValidationError('The ambulance request contains unsupported fields.');
  const reason = text(body.reason, 'reason', 1000)!;
  const pickupLocation = nullableText(body.pickupLocation, 'pickupLocation', 500);
  const details = callerDetails({ callerPhone: body.callerPhone, pickupLatitude: body.pickupLatitude, pickupLongitude: body.pickupLongitude });
  if (!pickupLocation && details.pickupLatitude === null) throw new ValidationError('Give a pickup address or share the phone location.');
  const priority = nullableText(body.priority, 'priority', 30) ?? 'emergency';
  if (!['emergency', 'urgent', 'routine'].includes(priority)) throw new ValidationError('priority must be emergency, urgent or routine.');
  const notes = nullableText(body.notes, 'notes', 2000);
  return transaction(async (client) => {
    const facilityId = await ambulanceFacility(client, identity.organizationId);
    const scope = { organizationId: identity.organizationId, authUserId: '' };
    const action = await beginAction(client, scope, { appUserId: identity.appUserId, staffId: '' }, facilityId, 'ambulance_request.patient_app', key, body);
    if (action.replay) return action.replay;
    const patient = await client.query<{ name: string | null; phone: string | null }>(`
      SELECT NULLIF(concat_ws(' ',p.first_name,p.middle_name,p.last_name),'') AS name,
        (SELECT pc.contact_value FROM hms.patient_contacts pc WHERE pc.patient_id=p.id AND pc.active AND pc.contact_type='phone' ORDER BY pc.is_primary DESC LIMIT 1) AS phone
      FROM hms.patients p WHERE p.id=$1::uuid AND p.organization_id=$2::uuid`, [identity.patientId, identity.organizationId]);
    if (!patient.rows[0]) throw new NotFoundError('The patient record linked to this account could not be found.');
    const requestNumber = await nextNumber(client, identity.organizationId, facilityId, 'AMBULANCE-REQUEST', 'AMB-');
    const inserted = await client.query<{ id: string; status: string }>(`
      INSERT INTO hms.ambulance_requests(facility_id,patient_id,request_number,requested_by,request_source,transport_type,priority,reason,
        pickup_location,special_requirements,status,caller_name,caller_phone,pickup_latitude,pickup_longitude)
      VALUES($1::uuid,$2::uuid,$3,$4::uuid,'patient_app','emergency',$5,$6,$7,$8,'requested',$9,$10,$11,$12) RETURNING id,status`,
    [facilityId, identity.patientId, requestNumber, identity.appUserId, priority, reason, pickupLocation, notes,
      patient.rows[0].name, details.callerPhone ?? patient.rows[0].phone, details.pickupLatitude, details.pickupLongitude]);
    const result: MutationResult = { id: inserted.rows[0].id, resourceType: 'ambulance_request', status: inserted.rows[0].status };
    // The patient has no staff record, so the audit row is written directly with their app user.
    await client.query(`INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,action,entity_type,entity_id,new_values)
      VALUES($1::uuid,$2::uuid,$3::uuid,'ambulance_request.patient_app','ambulance_request',$4::uuid,$5::jsonb)`,
    [identity.organizationId, identity.appUserId, identity.patientId, result.id, JSON.stringify({ requestNumber, priority, source: 'patient_app' })]);
    await completeAction(client, action.id, result);
    return { ...result, requestNumber };
  });
}

/** The patient's own requests with dispatch and trip times, newest first. */
export async function listPatientAppRequests(identity: PatientAppIdentity) {
  const result = await query<DbRow>(`
    SELECT r.id,r.request_number AS "requestNumber",r.status,r.priority,r.reason,r.pickup_location AS "pickupLocation",
      r.requested_at AS "requestedAt",d.dispatched_at AS "dispatchedAt",a.registration_number AS "vehiclePlate",
      t.pickup_arrival_at AS "arrivedAtPickupAt",t.arrived_destination_at AS "arrivedAtHospitalAt",t.completed_at AS "completedAt"
    FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id
    LEFT JOIN LATERAL (SELECT * FROM hms.ambulance_dispatches d WHERE d.ambulance_request_id=r.id ORDER BY d.dispatched_at DESC LIMIT 1) d ON true
    LEFT JOIN hms.ambulances a ON a.id=d.ambulance_id
    LEFT JOIN LATERAL (SELECT * FROM hms.ambulance_transports t WHERE t.ambulance_dispatch_id=d.id ORDER BY t.created_at DESC LIMIT 1) t ON true
    WHERE r.patient_id=$1::uuid AND f.organization_id=$2::uuid
    ORDER BY r.requested_at DESC LIMIT 20
  `, [identity.patientId, identity.organizationId]);
  return result.rows;
}
