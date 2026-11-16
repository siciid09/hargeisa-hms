import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { nextTaskStatus, stableRequestHash } from './housekeeping.rules.mjs';
import {
  HousekeepingInputError,
  type CreateHousekeepingTaskInput,
  type HousekeepingListInput,
  parseTaskActionInput,
} from './housekeeping.validation';

type DbRow = Record<string, unknown>;
type Actor = { appUserId: string; staffId: string; displayName: string };
type Scope = { facilityId: string; departmentId: string | null };

function allowedNextStatus(currentStatus: string, action: string) {
  try { return nextTaskStatus(currentStatus, action); }
  catch { throw new ConflictError('The requested Housekeeping action is not allowed from the current status.'); }
}

const TASK_SELECT = `
  SELECT t.*, f.name AS facility_name, d.name AS department_name,
         l.name AS location_name,
         coalesce(requester.display_name, concat_ws(' ', requester.first_name, requester.last_name)) AS requester_name,
         coalesce(assignee.display_name, concat_ws(' ', assignee.first_name, assignee.last_name)) AS assignee_name,
         coalesce(verifier.display_name, concat_ws(' ', verifier.first_name, verifier.last_name)) AS verifier_name,
         COALESCE((
           SELECT array_agg(DISTINCT p.code ORDER BY p.code)
           FROM hms.app_users au
           JOIN hms.staff actor_staff ON actor_staff.user_id = au.id
           JOIN hms.user_roles ur ON ur.user_id = au.id AND ur.active = true
           JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
           JOIN hms.role_permissions rp ON rp.role_id = r.id
           JOIN hms.permissions p ON p.id = rp.permission_id
           WHERE au.auth_user_id = $2::uuid AND au.status = 'active'
             AND actor_staff.organization_id = t.organization_id
             AND p.code IN ('housekeeping.schedule', 'housekeeping.assign', 'housekeeping.execute', 'housekeeping.verify', 'housekeeping.cancel')
             AND (r.organization_id = t.organization_id OR r.organization_id IS NULL)
             AND (ur.starts_at IS NULL OR ur.starts_at <= now())
             AND (ur.ends_at IS NULL OR ur.ends_at >= now())
             AND (ur.facility_id IS NULL OR ur.facility_id = t.facility_id)
             AND (ur.department_id IS NULL OR ur.department_id = t.department_id)
         ), ARRAY[]::text[]) AS capabilities
  FROM hms.housekeeping_tasks t
  JOIN hms.facilities f ON f.id = t.facility_id AND f.organization_id = t.organization_id
  LEFT JOIN hms.departments d ON d.id = t.department_id AND d.facility_id = t.facility_id
  LEFT JOIN hms.locations l ON l.id = t.location_id AND l.facility_id = t.facility_id
  JOIN hms.staff requester ON requester.id = t.requested_by_staff_id AND requester.organization_id = t.organization_id
  LEFT JOIN hms.staff assignee ON assignee.id = t.assigned_staff_id AND assignee.organization_id = t.organization_id
  LEFT JOIN hms.staff verifier ON verifier.id = t.verified_by_staff_id AND verifier.organization_id = t.organization_id
`;
const TASK_SELECT_DETAIL = TASK_SELECT.replaceAll('au.auth_user_id = $2::uuid', 'au.auth_user_id = $3::uuid');

const READ_SCOPE = `
  EXISTS (
    SELECT 1
    FROM hms.app_users au
    JOIN hms.staff actor_staff ON actor_staff.user_id = au.id
    JOIN hms.user_roles ur ON ur.user_id = au.id
    JOIN hms.roles r ON r.id = ur.role_id
    JOIN hms.role_permissions rp ON rp.role_id = r.id
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE au.auth_user_id = $2::uuid
      AND au.status = 'active'
      AND actor_staff.organization_id = t.organization_id
      AND p.code = 'housekeeping.read'
      AND ur.active = true AND r.active = true
      AND (r.organization_id = t.organization_id OR r.organization_id IS NULL)
      AND (ur.starts_at IS NULL OR ur.starts_at <= now())
      AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      AND (ur.facility_id IS NULL OR ur.facility_id = t.facility_id)
      AND (ur.department_id IS NULL OR ur.department_id = t.department_id)
  )
`;
const READ_SCOPE_DETAIL = READ_SCOPE.replace('au.auth_user_id = $2::uuid', 'au.auth_user_id = $3::uuid');

function mapTask(row: DbRow) {
  const iso = (value: unknown) => value == null ? null : value instanceof Date ? value.toISOString() : String(value);
  return {
    id: row.id,
    facilityId: row.facility_id,
    facilityName: row.facility_name,
    departmentId: row.department_id,
    departmentName: row.department_name,
    locationId: row.location_id,
    locationName: row.location_name,
    taskType: row.task_type,
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    scheduledAt: iso(row.scheduled_at),
    startedAt: iso(row.started_at),
    completedAt: iso(row.completed_at),
    verifiedAt: iso(row.verified_at),
    cancelledAt: iso(row.cancelled_at),
    cancellationReason: row.cancellation_reason,
    requesterName: row.requester_name,
    assignedStaffId: row.assigned_staff_id,
    assigneeName: row.assignee_name || null,
    verifierName: row.verifier_name || null,
    capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
    version: Number(row.version),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapEvent(row: DbRow) {
  const iso = (value: unknown) => value == null ? null : value instanceof Date ? value.toISOString() : String(value);
  return {
    id: row.id,
    taskVersion: Number(row.task_version),
    action: row.action,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actorName: row.actor_name,
    previousAssigneeName: row.previous_assignee_name || null,
    assigneeName: row.assignee_name || null,
    reason: row.reason,
    details: row.details,
    occurredAt: iso(row.occurred_at),
  };
}

function toValidationError(error: unknown): never {
  if (error instanceof HousekeepingInputError) throw new ValidationError(error.message);
  throw error;
}

async function actorFor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{
    app_user_id: string;
    staff_id: string;
    display_name: string | null;
    first_name: string;
    last_name: string;
  }>(`
    SELECT u.id AS app_user_id, s.id AS staff_id, s.display_name, s.first_name, s.last_name
    FROM hms.app_users u
    JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2::uuid
    WHERE u.auth_user_id = $1::uuid AND u.status = 'active' AND s.employment_status = 'active'
    ORDER BY s.updated_at DESC, s.id
    LIMIT 1
  `, [auth.userId, auth.organizationId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('An active staff identity for the authenticated account was not found in this organization.');
  return {
    appUserId: row.app_user_id,
    staffId: row.staff_id,
    displayName: row.display_name || `${row.first_name} ${row.last_name}`.trim(),
  };
}

async function resolveTaskScope(
  client: PoolClient,
  organizationId: string,
  facilityId: string,
  departmentId: string | null,
  locationId: string | null,
): Promise<Scope> {
  const result = await client.query<{
    facility_id: string;
    department_id: string | null;
    location_department_id: string | null;
  }>(`
    SELECT f.id AS facility_id, d.id AS department_id, l.department_id AS location_department_id
    FROM hms.facilities f
    LEFT JOIN hms.departments d ON d.id = $3::uuid AND d.facility_id = f.id AND d.active = true
    LEFT JOIN hms.locations l ON l.id = $4::uuid AND l.facility_id = f.id AND l.active = true
    WHERE f.id = $2::uuid AND f.organization_id = $1::uuid AND f.active = true
      AND ($3::uuid IS NULL OR d.id IS NOT NULL)
      AND ($4::uuid IS NULL OR l.id IS NOT NULL)
      AND ($3::uuid IS NULL OR l.id IS NULL OR l.department_id IS NULL OR l.department_id = $3::uuid)
    LIMIT 1
  `, [organizationId, facilityId, departmentId, locationId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('An active facility and matching department or location were not found in this organization.');
  return {
    facilityId: row.facility_id,
    departmentId: row.department_id ?? row.location_department_id,
  };
}

export async function resolveCreateTaskScope(auth: AuthContext, input: CreateHousekeepingTaskInput): Promise<Scope> {
  return transaction((client) => resolveTaskScope(client, auth.organizationId, input.facilityId, input.departmentId, input.locationId));
}

async function validateTaskLocation(
  client: PoolClient,
  auth: AuthContext,
  input: CreateHousekeepingTaskInput,
): Promise<Scope> {
  return resolveTaskScope(client, auth.organizationId, input.facilityId, input.departmentId, input.locationId);
}

function hashPayload(input: unknown) {
  return createHash('sha256').update(stableRequestHash(input)).digest('hex');
}

function normalizeIdempotencyKey(value: string | null): string {
  const key = value?.trim();
  if (!key || key.length < 8 || key.length > 200) {
    throw new ValidationError('A valid Idempotency-Key header is required (8 to 200 characters).');
  }
  return key;
}

async function idempotent<T>(
  client: PoolClient,
  auth: AuthContext,
  actor: Actor,
  facilityId: string,
  operation: string,
  keyValue: string | null,
  input: unknown,
  work: (requestId: string) => Promise<T>,
): Promise<T> {
  const key = normalizeIdempotencyKey(keyValue);
  const requestHash = hashPayload(input);
  const lockKey = `${auth.organizationId}:${actor.appUserId}:${operation}:${key}`;
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
  const prior = await client.query<{ id: string; request_hash: string; request_status: string; response_json: T | null }>(`
    SELECT id, request_hash, request_status, response_json
    FROM hms.housekeeping_action_requests
    WHERE organization_id = $1::uuid AND actor_user_id = $2::uuid
      AND operation = $3 AND idempotency_key = $4
    FOR UPDATE
  `, [auth.organizationId, actor.appUserId, operation, key]);
  if (prior.rows[0]) {
    if (prior.rows[0].request_hash !== requestHash) {
      throw new ConflictError('This Idempotency-Key was already used for a different Housekeeping request.');
    }
    if (prior.rows[0].request_status !== 'completed' || prior.rows[0].response_json === null) {
      throw new ConflictError('The idempotent Housekeeping request is still in progress.');
    }
    return prior.rows[0].response_json;
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.housekeeping_action_requests
      (organization_id, facility_id, actor_user_id, operation, idempotency_key, request_hash)
    VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6)
    RETURNING id
  `, [auth.organizationId, facilityId, actor.appUserId, operation, key, requestHash]);
  const requestId = inserted.rows[0].id;
  const response = await work(requestId);
  await client.query(`
    UPDATE hms.housekeeping_action_requests
    SET request_status = 'completed', response_json = $2::jsonb, completed_at = now()
    WHERE id = $1::uuid
  `, [requestId, JSON.stringify(response)]);
  return response;
}

async function appendEvent(
  client: PoolClient,
  auth: AuthContext,
  actor: Actor,
  requestId: string,
  task: DbRow,
  input: {
    action: string;
    fromStatus: string | null;
    toStatus: string;
    previousAssigneeStaffId?: string | null;
    assignedStaffId?: string | null;
    reason?: string | null;
    details?: unknown;
  },
) {
  await client.query(`
    INSERT INTO hms.housekeeping_task_events (
      organization_id, facility_id, task_id, task_version, action, from_status, to_status,
      actor_user_id, actor_staff_id, previous_assigned_staff_id, assigned_staff_id,
      reason, details, action_request_id
    ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::uuid, $9::uuid,
      $10::uuid, $11::uuid, $12, $13::jsonb, $14::uuid)
  `, [
    auth.organizationId,
    task.facility_id,
    task.id,
    Number(task.version),
    input.action,
    input.fromStatus,
    input.toStatus,
    actor.appUserId,
    actor.staffId,
    input.previousAssigneeStaffId ?? null,
    input.assignedStaffId ?? null,
    input.reason ?? null,
    JSON.stringify(input.details ?? {}),
    requestId,
  ]);
  await writeAuditEvent(client, {
    organizationId: auth.organizationId,
    authUserId: auth.userId,
    action: `housekeeping.${input.action}`,
    entityType: 'housekeeping_task',
    entityId: String(task.id),
    oldValues: { status: input.fromStatus, assignedStaffId: input.previousAssigneeStaffId ?? null },
    newValues: { status: input.toStatus, assignedStaffId: input.assignedStaffId ?? null, version: Number(task.version) },
    reason: input.reason ?? undefined,
    requestId,
  });
}

async function makeTaskUpdate(
  client: PoolClient,
  auth: AuthContext,
  actor: Actor,
  requestId: string,
  before: DbRow,
  action: string,
  updates: Record<string, unknown>,
  event: {
    toStatus: string;
    reason?: string | null;
    details?: unknown;
    assignedStaffId?: string | null;
  },
) {
  const status = event.toStatus;
  const oldAssigned = before.assigned_staff_id == null ? null : String(before.assigned_staff_id);
  const newAssigned = event.assignedStaffId === undefined ? oldAssigned : event.assignedStaffId;
  const result = await client.query<DbRow>(`
    UPDATE hms.housekeeping_tasks
    SET status = $4,
        scheduled_at = coalesce($5::timestamptz, scheduled_at),
        assigned_staff_id = $6::uuid,
        started_at = coalesce($7::timestamptz, started_at),
        completed_at = coalesce($8::timestamptz, completed_at),
        verified_at = coalesce($9::timestamptz, verified_at),
        verified_by_user_id = coalesce($10::uuid, verified_by_user_id),
        verified_by_staff_id = coalesce($11::uuid, verified_by_staff_id),
        cancelled_at = coalesce($12::timestamptz, cancelled_at),
        cancellation_reason = coalesce($13::text, cancellation_reason),
        updated_by_user_id = $14::uuid,
        updated_by_staff_id = $15::uuid,
        updated_at = now(), version = version + 1
    WHERE id = $1::uuid AND organization_id = $2::uuid AND facility_id = $3::uuid
      AND version = $16::integer
    RETURNING *
  `, [
    before.id,
    auth.organizationId,
    before.facility_id,
    status,
    updates.scheduledAt ?? null,
    newAssigned,
    updates.startedAt ?? null,
    updates.completedAt ?? null,
    updates.verifiedAt ?? null,
    updates.verifiedByUserId ?? null,
    updates.verifiedByStaffId ?? null,
    updates.cancelledAt ?? null,
    updates.cancellationReason ?? null,
    actor.appUserId,
    actor.staffId,
    Number(before.version),
  ]);
  const after = result.rows[0];
  if (!after) throw new ConflictError('Housekeeping task version is stale. Reload the task and retry.');
  await appendEvent(client, auth, actor, requestId, after, {
    action,
    fromStatus: String(before.status),
    toStatus: status,
    previousAssigneeStaffId: oldAssigned,
    assignedStaffId: newAssigned,
    reason: event.reason,
    details: event.details,
  });
  return after;
}

async function lockTask(client: PoolClient, auth: AuthContext, taskId: string) {
  const result = await client.query<DbRow>(`
    SELECT * FROM hms.housekeeping_tasks
    WHERE id = $1::uuid AND organization_id = $2::uuid
    FOR UPDATE
  `, [taskId, auth.organizationId]);
  const task = result.rows[0];
  if (!task) throw new NotFoundError('Housekeeping task was not found in this organization.');
  return task;
}

function checkVersion(task: DbRow, expectedVersion: number) {
  if (Number(task.version) !== expectedVersion) {
    throw new ConflictError('Housekeeping task version is stale. Reload the task and retry.');
  }
}

async function assertEligibleAssignee(
  client: PoolClient,
  auth: AuthContext,
  staffId: string,
  facilityId: string,
  departmentId: string | null,
) {
  const result = await client.query(`
    SELECT 1
    FROM hms.staff s
    JOIN hms.staff_department_assignments da ON da.staff_id = s.id AND da.active = true
    JOIN hms.departments d ON d.id = da.department_id AND d.facility_id = $3::uuid AND d.active = true
    JOIN hms.app_users u ON u.id = s.user_id AND u.status = 'active'
    JOIN hms.user_roles ur ON ur.user_id = u.id AND ur.active = true
    JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
    JOIN hms.role_permissions rp ON rp.role_id = r.id
    JOIN hms.permissions p ON p.id = rp.permission_id AND p.code = 'housekeeping.execute'
    WHERE s.id = $1::uuid AND s.organization_id = $2::uuid AND s.employment_status = 'active'
      AND ( $4::uuid IS NULL OR d.id = $4::uuid )
      AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
      AND (ur.starts_at IS NULL OR ur.starts_at <= now())
      AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      AND (ur.facility_id IS NULL OR ur.facility_id = $3::uuid)
      AND (ur.department_id IS NULL OR ur.department_id = d.id)
      AND (da.starts_at IS NULL OR da.starts_at <= now())
      AND (da.ends_at IS NULL OR da.ends_at >= now())
    LIMIT 1
  `, [staffId, auth.organizationId, facilityId, departmentId]);
  if (!result.rowCount) {
    throw new ValidationError('The selected staff member is not active, facility-assigned, and authorized to execute Housekeeping tasks in this scope.');
  }
}

export async function findTaskScope(organizationId: string, taskId: string): Promise<Scope> {
  const result = await query<{ facility_id: string; department_id: string | null }>(`
    SELECT facility_id, department_id FROM hms.housekeeping_tasks
    WHERE id = $1::uuid AND organization_id = $2::uuid
  `, [taskId, organizationId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('Housekeeping task was not found in this organization.');
  return { facilityId: row.facility_id, departmentId: row.department_id };
}

export async function createTask(auth: AuthContext, input: CreateHousekeepingTaskInput, key: string | null) {
  try {
    return await transaction(async (client) => {
      const scope = await resolveTaskScope(client, auth.organizationId, input.facilityId, input.departmentId, input.locationId);
      const actor = await actorFor(client, auth);
      return idempotent(client, auth, actor, scope.facilityId, 'housekeeping.create', key, input, async (requestId) => {
        const currentScope = await validateTaskLocation(client, auth, input);
        if (currentScope.departmentId !== scope.departmentId) throw new ConflictError('The location scope changed. Reload the request and retry.');
        const inserted = await client.query<DbRow>(`
          INSERT INTO hms.housekeeping_tasks (
            organization_id, facility_id, department_id, location_id, task_type, title,
            description, priority, requested_by_user_id, requested_by_staff_id,
            updated_by_user_id, updated_by_staff_id
          ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8,
            $9::uuid, $10::uuid, $9::uuid, $10::uuid)
          RETURNING *
        `, [auth.organizationId, scope.facilityId, scope.departmentId, input.locationId, input.taskType, input.title, input.description, input.priority, actor.appUserId, actor.staffId]);
        const task = inserted.rows[0];
        await appendEvent(client, auth, actor, requestId, task, {
          action: 'requested', fromStatus: null, toStatus: 'requested', details: { taskType: input.taskType, priority: input.priority },
        });
        return mapTask({ ...task, facility_name: null, department_name: null, location_name: null, requester_name: actor.displayName, assignee_name: null, verifier_name: null });
      });
    });
  } catch (error) { return toValidationError(error); }
}

export async function scheduleTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) {
  let input: { expectedVersion: number; scheduledAt: string };
  try { input = parseTaskActionInput('schedule', body) as { expectedVersion: number; scheduledAt: string }; }
  catch (error) { return toValidationError(error); }
  const scope = await findTaskScope(auth.organizationId, taskId);
  return transaction(async (client) => {
    const actor = await actorFor(client, auth);
    return idempotent(client, auth, actor, scope.facilityId, `housekeeping.${taskId}.schedule`, key, input, async (requestId) => {
      const task = await lockTask(client, auth, taskId); checkVersion(task, input.expectedVersion);
      if (!['requested', 'scheduled', 'assigned'].includes(String(task.status))) throw new ConflictError('Only a not-yet-started Housekeeping task can be scheduled.');
      const nextStatus = task.status === 'requested' ? allowedNextStatus(String(task.status), 'schedule') : String(task.status);
      const after = await makeTaskUpdate(client, auth, actor, requestId, task, 'scheduled', { scheduledAt: input.scheduledAt }, { toStatus: nextStatus });
      return mapTask({ ...after, facility_name: null, department_name: null, location_name: null, requester_name: null, assignee_name: null, verifier_name: null });
    });
  });
}

async function assignStaff(auth: AuthContext, taskId: string, body: unknown, key: string | null, reassignment: boolean) {
  let input: { expectedVersion: number; staffId: string };
  try { input = parseTaskActionInput(reassignment ? 'reassign' : 'assign', body) as { expectedVersion: number; staffId: string }; }
  catch (error) { return toValidationError(error); }
  const scope = await findTaskScope(auth.organizationId, taskId);
  return transaction(async (client) => {
    const actor = await actorFor(client, auth);
    return idempotent(client, auth, actor, scope.facilityId, `housekeeping.${taskId}.${reassignment ? 'reassign' : 'assign'}`, key, input, async (requestId) => {
      const task = await lockTask(client, auth, taskId); checkVersion(task, input.expectedVersion);
      if (reassignment) {
        if (task.status !== 'assigned' || task.assigned_staff_id == null) throw new ConflictError('Only an assigned Housekeeping task can be reassigned.');
      } else if (!['requested', 'scheduled', 'returned_for_rework'].includes(String(task.status))) {
        throw new ConflictError('This Housekeeping task is not available for assignment. Use the reassignment action for an assigned task.');
      }
      await assertEligibleAssignee(client, auth, input.staffId, scope.facilityId, scope.departmentId);
      const nextStatus = task.status === 'returned_for_rework' || task.status === 'requested' || task.status === 'scheduled'
        ? allowedNextStatus(String(task.status), 'assign') : String(task.status);
      const after = await makeTaskUpdate(client, auth, actor, requestId, task, reassignment ? 'reassigned' : 'assigned', {}, {
        toStatus: nextStatus, assignedStaffId: input.staffId,
      });
      return mapTask({ ...after, facility_name: null, department_name: null, location_name: null, requester_name: null, assignee_name: null, verifier_name: null });
    });
  });
}

export async function assignTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) {
  return assignStaff(auth, taskId, body, key, false);
}

export async function reassignTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) {
  return assignStaff(auth, taskId, body, key, true);
}

async function transitionTask(auth: AuthContext, taskId: string, action: string, body: unknown, key: string | null) {
  let input: ReturnType<typeof parseTaskActionInput>;
  try { input = parseTaskActionInput(action, body); }
  catch (error) { return toValidationError(error); }
  const scope = await findTaskScope(auth.organizationId, taskId);
  return transaction(async (client) => {
    const actor = await actorFor(client, auth);
    return idempotent(client, auth, actor, scope.facilityId, `housekeeping.${taskId}.${action}`, key, input, async (requestId) => {
      const task = await lockTask(client, auth, taskId); checkVersion(task, input.expectedVersion);
      const current = String(task.status);
      const nextStatus = allowedNextStatus(current, action);
      let updates: Record<string, unknown> = {};
      let event: { toStatus: string; reason?: string | null; details?: unknown; assignedStaffId?: string | null } = { toStatus: nextStatus };
      if (action === 'start') updates = { startedAt: new Date().toISOString() };
      if (action === 'complete') {
        const completionNote = 'completionNote' in input ? input.completionNote : null;
        updates = { completedAt: new Date().toISOString() };
        event = { toStatus: nextStatus, details: completionNote ? { completionNote } : {} };
      }
      if (action === 'verify') {
        updates = { verifiedAt: new Date().toISOString(), verifiedByUserId: actor.appUserId, verifiedByStaffId: actor.staffId };
      }
      if (action === 'rework') {
        const reason = 'reason' in input ? input.reason : null;
        event = { toStatus: nextStatus, reason, details: { reason } };
      }
      if (action === 'cancel') {
        const reason = 'reason' in input ? input.reason : null;
        updates = { cancelledAt: new Date().toISOString(), cancellationReason: reason };
        event = { toStatus: nextStatus, reason, details: { reason } };
      }
      const eventAction = action === 'start' ? 'started'
        : action === 'complete' ? 'completed'
          : action === 'verify' ? 'verified'
            : action === 'rework' ? 'returned_for_rework'
              : action === 'cancel' ? 'cancelled' : action;
      const after = await makeTaskUpdate(client, auth, actor, requestId, task, eventAction, updates, event);
      return mapTask({ ...after, facility_name: null, department_name: null, location_name: null, requester_name: null, assignee_name: null, verifier_name: null });
    });
  });
}

export async function startTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) { return transitionTask(auth, taskId, 'start', body, key); }
export async function completeTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) { return transitionTask(auth, taskId, 'complete', body, key); }
export async function verifyTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) { return transitionTask(auth, taskId, 'verify', body, key); }
export async function returnTaskForRework(auth: AuthContext, taskId: string, body: unknown, key: string | null) { return transitionTask(auth, taskId, 'rework', body, key); }
export async function cancelTask(auth: AuthContext, taskId: string, body: unknown, key: string | null) { return transitionTask(auth, taskId, 'cancel', body, key); }

export async function listTasks(auth: AuthContext, input: HousekeepingListInput) {
  const params = [auth.organizationId, auth.userId, input.facilityId, input.departmentId];
  const metrics = await query<{
    open_count: string;
    overdue_count: string;
    in_progress_count: string;
    completed_today_count: string;
    verification_pending_count: string;
    rework_count: string;
  }>(`
    SELECT count(*) FILTER (WHERE t.status NOT IN ('completed', 'verified', 'cancelled'))::text AS open_count,
      count(*) FILTER (WHERE t.scheduled_at < now() AND t.status IN ('requested', 'scheduled', 'assigned'))::text AS overdue_count,
      count(*) FILTER (WHERE t.status = 'in_progress')::text AS in_progress_count,
      count(*) FILTER (WHERE t.completed_at >= date_trunc('day', now()))::text AS completed_today_count,
      count(*) FILTER (WHERE t.status = 'completed')::text AS verification_pending_count,
      count(*) FILTER (WHERE t.status = 'returned_for_rework')::text AS rework_count
    FROM hms.housekeeping_tasks t
    WHERE t.organization_id = $1::uuid AND ${READ_SCOPE}
      AND ($3::uuid IS NULL OR t.facility_id = $3::uuid)
      AND ($4::uuid IS NULL OR t.department_id = $4::uuid)
  `, params);
  const filterParams = [...params, input.status, input.priority, input.search, input.limit];
  const rows = await query<DbRow>(`
    ${TASK_SELECT}
    WHERE t.organization_id = $1::uuid AND ${READ_SCOPE}
      AND ($3::uuid IS NULL OR t.facility_id = $3::uuid)
      AND ($4::uuid IS NULL OR t.department_id = $4::uuid)
      AND ($5::text IS NULL OR t.status = $5)
      AND ($6::text IS NULL OR t.priority = $6)
      AND ($7::text IS NULL OR t.title ILIKE '%' || $7 || '%' OR coalesce(l.name, '') ILIKE '%' || $7 || '%')
    ORDER BY CASE WHEN t.status IN ('requested', 'scheduled', 'assigned', 'in_progress', 'returned_for_rework') THEN 0 ELSE 1 END,
      CASE WHEN t.priority = 'urgent' THEN 0 ELSE 1 END,
      t.scheduled_at NULLS LAST, t.created_at DESC, t.id DESC
    LIMIT $8::integer
  `, filterParams);
  const m = metrics.rows[0];
  return {
    tasks: rows.rows.map(mapTask),
    metrics: {
      open: Number(m.open_count),
      overdueScheduled: Number(m.overdue_count),
      inProgress: Number(m.in_progress_count),
      completedToday: Number(m.completed_today_count),
      optionalVerificationPending: Number(m.verification_pending_count),
      returnedForRework: Number(m.rework_count),
    },
    configuration: {
      verificationPolicy: 'NOT_CONFIGURED',
      localTaskTypeConfiguration: 'NOT_CONFIGURED',
      priorityMeaning: 'Operational queue ordering only; no response-time target or clinical severity is configured.',
    },
  };
}

export async function getTaskDetail(auth: AuthContext, taskId: string) {
  const result = await query<DbRow>(`
    ${TASK_SELECT_DETAIL}
    WHERE t.id = $1::uuid AND t.organization_id = $2::uuid AND ${READ_SCOPE_DETAIL}
    LIMIT 1
  `, [taskId, auth.organizationId, auth.userId]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('Housekeeping task was not found in an authorized scope.');
  const events = await query<DbRow>(`
    SELECT e.id, e.task_version, e.action, e.from_status, e.to_status, e.reason, e.details, e.occurred_at,
      coalesce(actor.display_name, concat_ws(' ', actor.first_name, actor.last_name)) AS actor_name,
      coalesce(previous_assignee.display_name, concat_ws(' ', previous_assignee.first_name, previous_assignee.last_name)) AS previous_assignee_name,
      coalesce(assignee.display_name, concat_ws(' ', assignee.first_name, assignee.last_name)) AS assignee_name
    FROM hms.housekeeping_task_events e
    JOIN hms.staff actor ON actor.id = e.actor_staff_id AND actor.organization_id = e.organization_id
    LEFT JOIN hms.staff previous_assignee ON previous_assignee.id = e.previous_assigned_staff_id AND previous_assignee.organization_id = e.organization_id
    LEFT JOIN hms.staff assignee ON assignee.id = e.assigned_staff_id AND assignee.organization_id = e.organization_id
    WHERE e.task_id = $1::uuid AND e.organization_id = $2::uuid
    ORDER BY e.task_version DESC
  `, [taskId, auth.organizationId]);
  return { task: mapTask(row), history: events.rows.map(mapEvent), configuration: { verificationPolicy: 'NOT_CONFIGURED' } };
}

export async function listOptions(auth: AuthContext) {
  const scopeParams = [auth.organizationId, auth.userId];
  const scopeAccess = `
    EXISTS (
      SELECT 1 FROM hms.app_users au
      JOIN hms.staff actor_staff ON actor_staff.user_id = au.id
      JOIN hms.user_roles ur ON ur.user_id = au.id AND ur.active = true
      JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
      JOIN hms.role_permissions rp ON rp.role_id = r.id
      JOIN hms.permissions p ON p.id = rp.permission_id
      WHERE au.auth_user_id = $2::uuid AND au.status = 'active'
        AND actor_staff.organization_id = $1::uuid
        AND p.code IN ('housekeeping.read', 'housekeeping.create')
        AND (r.organization_id = $1::uuid OR r.organization_id IS NULL)
        AND (ur.starts_at IS NULL OR ur.starts_at <= now())
        AND (ur.ends_at IS NULL OR ur.ends_at >= now())
        AND (ur.facility_id IS NULL OR ur.facility_id = f.id)
        AND (ur.department_id IS NULL OR ur.department_id = d.id)
    )
  `;
  const facilities = await query<DbRow>(`
    SELECT DISTINCT f.id, f.code, f.name
    FROM hms.facilities f LEFT JOIN hms.departments d ON d.facility_id = f.id AND d.active = true
    WHERE f.organization_id = $1::uuid AND f.active = true AND ${scopeAccess}
    ORDER BY f.name
  `, scopeParams);
  const departments = await query<DbRow>(`
    SELECT DISTINCT d.id, d.facility_id, d.code, d.name
    FROM hms.departments d JOIN hms.facilities f ON f.id = d.facility_id
    WHERE f.organization_id = $1::uuid AND f.active = true AND d.active = true AND ${scopeAccess}
    ORDER BY d.name
  `, scopeParams);
  const locations = await query<DbRow>(`
    SELECT DISTINCT l.id, l.facility_id, l.department_id, l.code, l.name, l.location_type, l.floor
    FROM hms.locations l JOIN hms.facilities f ON f.id = l.facility_id
    LEFT JOIN hms.departments d ON d.id = l.department_id AND d.facility_id = l.facility_id
    WHERE f.organization_id = $1::uuid AND f.active = true AND l.active = true AND ${scopeAccess}
    ORDER BY l.name
  `, scopeParams);
  const createScopes = await query<{ facility_id: string; department_id: string | null }>(`
    SELECT DISTINCT f.id AS facility_id, d.id AS department_id
    FROM hms.facilities f LEFT JOIN hms.departments d ON d.facility_id = f.id AND d.active = true
    WHERE f.organization_id = $1::uuid AND f.active = true AND EXISTS (
      SELECT 1 FROM hms.app_users au
      JOIN hms.staff actor_staff ON actor_staff.user_id = au.id
      JOIN hms.user_roles ur ON ur.user_id = au.id AND ur.active = true
      JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
      JOIN hms.role_permissions rp ON rp.role_id = r.id
      JOIN hms.permissions p ON p.id = rp.permission_id
      WHERE au.auth_user_id = $2::uuid AND au.status = 'active'
        AND actor_staff.organization_id = $1::uuid AND p.code = 'housekeeping.create'
        AND (r.organization_id = $1::uuid OR r.organization_id IS NULL)
        AND (ur.starts_at IS NULL OR ur.starts_at <= now())
        AND (ur.ends_at IS NULL OR ur.ends_at >= now())
        AND (ur.facility_id IS NULL OR ur.facility_id = f.id)
        AND (ur.department_id IS NULL OR ur.department_id = d.id)
    )
    ORDER BY f.id, d.id
  `, scopeParams);
  const permissions = await query<{ code: string }>(`
    SELECT DISTINCT p.code
    FROM hms.app_users au
    JOIN hms.staff s ON s.user_id = au.id AND s.organization_id = $1::uuid
    JOIN hms.user_roles ur ON ur.user_id = au.id AND ur.active = true
    JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
    JOIN hms.role_permissions rp ON rp.role_id = r.id
    JOIN hms.permissions p ON p.id = rp.permission_id
    WHERE au.auth_user_id = $2::uuid AND au.status = 'active'
      AND p.code LIKE 'housekeeping.%'
      AND (r.organization_id = $1::uuid OR r.organization_id IS NULL)
      AND (ur.starts_at IS NULL OR ur.starts_at <= now())
      AND (ur.ends_at IS NULL OR ur.ends_at >= now())
  `, scopeParams);
  return {
    facilities: facilities.rows,
    createScopes: createScopes.rows,
    departments: departments.rows,
    locations: locations.rows,
    taskTypes: ['routine_cleaning', 'room_turnover', 'discharge_cleaning', 'scheduled_area_cleaning', 'urgent_cleaning_request', 'special_request'],
    priorities: ['standard', 'urgent'],
    permissions: permissions.rows.map((row) => row.code),
    configuration: {
      taskTypeConfiguration: 'NOT_CONFIGURED',
      verificationPolicy: 'NOT_CONFIGURED',
      priorityMeaning: 'Operational queue ordering only; no response-time target or clinical severity is configured.',
    },
  };
}

export async function listEligibleAssignees(auth: AuthContext, facilityId: string, departmentId: string | null) {
  const result = await query<DbRow>(`
    SELECT DISTINCT s.id, coalesce(s.display_name, concat_ws(' ', s.first_name, s.last_name)) AS name,
      d.id AS department_id, d.name AS department_name
    FROM hms.staff s
    JOIN hms.staff_department_assignments da ON da.staff_id = s.id AND da.active = true
    JOIN hms.departments d ON d.id = da.department_id AND d.facility_id = $2::uuid AND d.active = true
    JOIN hms.app_users u ON u.id = s.user_id AND u.status = 'active'
    JOIN hms.user_roles ur ON ur.user_id = u.id AND ur.active = true
    JOIN hms.roles r ON r.id = ur.role_id AND r.active = true
    JOIN hms.role_permissions rp ON rp.role_id = r.id
    JOIN hms.permissions p ON p.id = rp.permission_id AND p.code = 'housekeeping.execute'
    WHERE s.organization_id = $1::uuid AND s.employment_status = 'active'
      AND ($3::uuid IS NULL OR d.id = $3::uuid)
      AND (r.organization_id = $1::uuid OR r.organization_id IS NULL)
      AND (ur.starts_at IS NULL OR ur.starts_at <= now())
      AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      AND (ur.facility_id IS NULL OR ur.facility_id = $2::uuid)
      AND (ur.department_id IS NULL OR ur.department_id = d.id)
      AND (da.starts_at IS NULL OR da.starts_at <= now())
      AND (da.ends_at IS NULL OR da.ends_at >= now())
    ORDER BY name
  `, [auth.organizationId, facilityId, departmentId]);
  return result.rows;
}

