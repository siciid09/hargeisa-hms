import type { PoolClient } from 'pg';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import type { AuthContext } from '@/lib/auth';
import { transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { isSupportTerminal, nextSupportStatus, stableSupportRequestHash } from './support.rules.mjs';
import {
  parseCreateSupportTicketInput,
  parseListSupportTicketsInput,
  parseSupportActionInput,
  parseSupportIdempotencyKey,
  type CreateSupportTicketInput,
  type SupportAction,
  type SupportActionInput,
} from './support.validation';

type DbRow = Record<string, unknown>;
type Actor = { userId: string; staffId: string };
type Scope = { facilityId: string | null; departmentId: string | null };
type TicketRow = DbRow & {
  id: string; organization_id: string; facility_id: string | null; department_id: string | null;
  requester_user_id: string; requester_staff_id: string; category: string; priority: string;
  title: string; description: string; status: string; assigned_staff_id: string | null; version: number;
};

async function resolveActor(client: PoolClient, auth: AuthContext): Promise<Actor> {
  const result = await client.query<{ user_id: string; staff_id: string }>(
    "SELECT u.id AS user_id,s.id AS staff_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id " +
    "WHERE u.auth_user_id=$1::uuid AND u.status='active' AND s.organization_id=$2::uuid " +
    "AND s.employment_status='active' ORDER BY s.id LIMIT 2",
    [auth.userId, auth.organizationId],
  );
  if (result.rows.length !== 1) {
    throw new ForbiddenError('The authenticated account must map to exactly one active staff record in this organization.');
  }
  return { userId: result.rows[0].user_id, staffId: result.rows[0].staff_id };
}

async function hasPermission(client: PoolClient, auth: AuthContext, codes: string[], scope: Scope): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id " +
    "JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id " +
    "JOIN hms.role_permissions rp ON rp.role_id=r.id JOIN hms.permissions p ON p.id=rp.permission_id " +
    "WHERE u.auth_user_id=$1::uuid AND u.status='active' AND s.organization_id=$2::uuid " +
    "AND s.employment_status='active' AND ur.active=true AND r.active=true " +
    "AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
    "AND (r.organization_id=$2::uuid OR r.organization_id IS NULL) AND p.code=ANY($3::text[]) " +
    "AND (($4::uuid IS NULL AND ur.facility_id IS NULL) OR ($4::uuid IS NOT NULL AND (ur.facility_id IS NULL OR ur.facility_id=$4::uuid))) " +
    "AND (($5::uuid IS NULL AND ur.department_id IS NULL) OR ($5::uuid IS NOT NULL AND (ur.department_id IS NULL OR ur.department_id=$5::uuid)))) AS allowed",
    [auth.userId, auth.organizationId, codes, scope.facilityId, scope.departmentId],
  );
  return result.rows[0]?.allowed === true;
}

async function logPermissionDiagnostic(client: PoolClient, auth: AuthContext, codes: string[], scope: Scope) {
  if (process.env.NODE_ENV !== 'development') return;
  try {
    const diagnostic = await client.query<{
      active_actor_count: number | string;
      eligible_role_assignment_count: number | string;
      permission_assignment_count: number | string;
      scope_matching_assignment_count: number | string;
    }>(
      `
        WITH active_actor AS (
          SELECT u.id
          FROM hms.app_users u
          INNER JOIN hms.staff s ON s.user_id = u.id
          WHERE u.auth_user_id = $1::uuid
            AND u.status = 'active'
            AND s.organization_id = $2::uuid
            AND s.employment_status = 'active'
        )
        SELECT
          count(DISTINCT a.id)::integer AS active_actor_count,
          count(DISTINCT ur.id) FILTER (WHERE
            ur.active = true AND r.active = true
            AND (ur.starts_at IS NULL OR ur.starts_at <= now())
            AND (ur.ends_at IS NULL OR ur.ends_at >= now())
            AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
          )::integer AS eligible_role_assignment_count,
          count(DISTINCT ur.id) FILTER (WHERE
            ur.active = true AND r.active = true
            AND (ur.starts_at IS NULL OR ur.starts_at <= now())
            AND (ur.ends_at IS NULL OR ur.ends_at >= now())
            AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
            AND p.code = ANY($3::text[])
          )::integer AS permission_assignment_count,
          count(DISTINCT ur.id) FILTER (WHERE
            ur.active = true AND r.active = true
            AND (ur.starts_at IS NULL OR ur.starts_at <= now())
            AND (ur.ends_at IS NULL OR ur.ends_at >= now())
            AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
            AND p.code = ANY($3::text[])
            AND (($4::uuid IS NULL AND ur.facility_id IS NULL)
              OR ($4::uuid IS NOT NULL AND (ur.facility_id IS NULL OR ur.facility_id = $4::uuid)))
            AND (($5::uuid IS NULL AND ur.department_id IS NULL)
              OR ($5::uuid IS NOT NULL AND (ur.department_id IS NULL OR ur.department_id = $5::uuid)))
          )::integer AS scope_matching_assignment_count
        FROM active_actor a
        LEFT JOIN hms.user_roles ur ON ur.user_id = a.id
        LEFT JOIN hms.roles r ON r.id = ur.role_id
        LEFT JOIN hms.role_permissions rp ON rp.role_id = r.id
        LEFT JOIN hms.permissions p ON p.id = rp.permission_id
      `,
      [auth.userId, auth.organizationId, codes, scope.facilityId, scope.departmentId],
    );
    const counts = diagnostic.rows[0];
    const scopeKind = scope.facilityId === null
      ? 'organization-wide'
      : scope.departmentId === null ? 'facility' : 'facility-and-department';
    console.warn('[support.authorization] permission not applicable', {
      permissionCodes: codes,
      scopeKind,
      activeActorCount: Number(counts?.active_actor_count ?? 0),
      eligibleRoleAssignmentCount: Number(counts?.eligible_role_assignment_count ?? 0),
      permissionAssignmentCount: Number(counts?.permission_assignment_count ?? 0),
      scopeMatchingAssignmentCount: Number(counts?.scope_matching_assignment_count ?? 0),
    });
  } catch {
    console.warn('[support.authorization] aggregate diagnostics unavailable', {
      permissionCodes: codes,
    });
  }
}

async function requirePermission(client: PoolClient, auth: AuthContext, codes: string[], scope: Scope) {
  if (!await hasPermission(client, auth, codes, scope)) {
    await logPermissionDiagnostic(client, auth, codes, scope);
    throw new ForbiddenError('You do not have permission to perform this Support action in the requested scope.');
  }
}

async function validateScope(client: PoolClient, organizationId: string, facilityId?: string | null, departmentId?: string | null): Promise<Scope> {
  let facility = facilityId ?? null;
  const department = departmentId ?? null;
  if (facility) {
    const found = await client.query(
      "SELECT 1 FROM hms.facilities WHERE id=$1::uuid AND organization_id=$2::uuid AND active=true",
      [facility, organizationId],
    );
    if (!found.rowCount) throw new NotFoundError('Support facility was not found in this organization.');
  }
  if (department) {
    const found = await client.query<{ facility_id: string }>(
      "SELECT d.facility_id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id " +
      "WHERE d.id=$1::uuid AND f.organization_id=$2::uuid AND d.active=true AND f.active=true",
      [department, organizationId],
    );
    if (!found.rowCount) throw new NotFoundError('Support department was not found in this organization.');
    if (facility && facility !== found.rows[0].facility_id) {
      throw new NotFoundError('Support department was not found in this facility.');
    }
    facility ??= found.rows[0].facility_id;
  }
  return { facilityId: facility, departmentId: department };
}

function toTicket(row: TicketRow): DbRow {
  return {
    id: row.id, facilityId: row.facility_id, facilityName: row.facility_name ?? null,
    departmentId: row.department_id, departmentName: row.department_name ?? null,
    requesterUserId: row.requester_user_id, requesterStaffId: row.requester_staff_id,
    requesterName: row.requester_name ?? null, category: row.category, priority: row.priority,
    title: row.title, description: row.description, status: row.status,
    assignedStaffId: row.assigned_staff_id, assigneeName: row.assignee_name ?? null,
    resolutionSummary: row.resolution_summary ?? null, waitingReason: row.waiting_reason ?? null,
    cancellationReason: row.cancellation_reason ?? null, source: row.source,
    createdAt: row.created_at, updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null, closedAt: row.closed_at ?? null,
    cancelledAt: row.cancelled_at ?? null, version: Number(row.version),
  };
}

const ticketSelect =
  "SELECT t.*,f.name AS facility_name,d.name AS department_name," +
  "coalesce(requester.display_name,concat_ws(' ',requester.first_name,requester.last_name)) AS requester_name," +
  "coalesce(assignee.display_name,concat_ws(' ',assignee.first_name,assignee.last_name)) AS assignee_name " +
  "FROM hms.support_tickets t " +
  "LEFT JOIN hms.facilities f ON f.id=t.facility_id AND f.organization_id=t.organization_id " +
  "LEFT JOIN hms.departments d ON d.id=t.department_id AND d.facility_id=t.facility_id " +
  "JOIN hms.staff requester ON requester.id=t.requester_staff_id AND requester.organization_id=t.organization_id " +
  "LEFT JOIN hms.staff assignee ON assignee.id=t.assigned_staff_id AND assignee.organization_id=t.organization_id ";

async function ticketById(client: PoolClient, organizationId: string, ticketId: string, lock = false) {
  const result = await client.query<TicketRow>(
    ticketSelect + "WHERE t.organization_id=$1::uuid AND t.id=$2::uuid" + (lock ? " FOR UPDATE OF t" : ""),
    [organizationId, ticketId],
  );
  return result.rows[0] ?? null;
}

async function assertTicketRead(client: PoolClient, auth: AuthContext, actor: Actor, row: TicketRow) {
  const scope = { facilityId: row.facility_id, departmentId: row.department_id };
  if (row.requester_user_id === actor.userId && await hasPermission(client, auth, ['support.create'], scope)) return;
  await requirePermission(client, auth, ['support.read', 'support.manage'], scope);
}

async function beginActionRequest(
  client: PoolClient, auth: AuthContext, actor: Actor, operation: string, key: string, payload: unknown,
): Promise<{ id: string; replay: DbRow | null }> {
  const hash = stableSupportRequestHash(payload);
  const inserted = await client.query<{ id: string }>(
    "INSERT INTO hms.support_action_requests (organization_id,actor_user_id,actor_staff_id,operation,idempotency_key,request_hash) " +
    "VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) ON CONFLICT (organization_id,actor_user_id,operation,idempotency_key) " +
    "DO NOTHING RETURNING id",
    [auth.organizationId, actor.userId, actor.staffId, operation, key, hash],
  );
  if (inserted.rowCount) return { id: inserted.rows[0].id, replay: null };
  const existing = await client.query<{ id: string; request_hash: string; request_status: string; response_json: DbRow | null }>(
    "SELECT id,request_hash,request_status,response_json FROM hms.support_action_requests " +
    "WHERE organization_id=$1::uuid AND actor_user_id=$2::uuid AND operation=$3 AND idempotency_key=$4 FOR UPDATE",
    [auth.organizationId, actor.userId, operation, key],
  );
  const request = existing.rows[0];
  if (!request) throw new ConflictError('The Support action request could not be safely replayed.');
  if (request.request_hash !== hash) throw new ConflictError('This Idempotency-Key was already used with a different Support request.');
  if (request.request_status !== 'completed' || !request.response_json) {
    throw new ConflictError('The matching Support action is still being processed; retry with the same key.');
  }
  return { id: request.id, replay: request.response_json };
}

async function completeActionRequest(client: PoolClient, requestId: string, response: DbRow) {
  await client.query(
    "UPDATE hms.support_action_requests SET request_status='completed',response_json=$2::jsonb,completed_at=now() " +
    "WHERE id=$1::uuid AND request_status='pending'",
    [requestId, JSON.stringify(response)],
  );
}

async function insertEvent(client: PoolClient, args: {
  organizationId: string; ticketId: string; ticketVersion: number; action: string;
  fromStatus: string | null; toStatus: string; actor: Actor; previousAssigneeId: string | null;
  assigneeId: string | null; reason: string | null; actionRequestId: string;
}) {
  await client.query(
    "INSERT INTO hms.support_ticket_events (organization_id,ticket_id,ticket_version,action,from_status,to_status," +
    "actor_user_id,actor_staff_id,previous_assigned_staff_id,assigned_staff_id,reason,action_request_id) " +
    "VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7::uuid,$8::uuid,$9::uuid,$10::uuid,$11,$12::uuid)",
    [args.organizationId,args.ticketId,args.ticketVersion,args.action,args.fromStatus,args.toStatus,args.actor.userId,
      args.actor.staffId,args.previousAssigneeId,args.assigneeId,args.reason,args.actionRequestId],
  );
}

export async function listSupportOptions(auth: AuthContext) {
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    const codes = ['support.create'];
    const canCreateWithoutScope = await hasPermission(client, auth, codes, { facilityId: null, departmentId: null });
    const facilities = await client.query(
      "SELECT DISTINCT f.id,f.name FROM hms.facilities f WHERE f.organization_id=$1::uuid AND f.active=true AND EXISTS (" +
      "SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id JOIN hms.role_permissions rp ON rp.role_id=r.id " +
      "JOIN hms.permissions p ON p.id=rp.permission_id JOIN hms.app_users u ON u.id=ur.user_id JOIN hms.staff s ON s.user_id=u.id " +
      "WHERE u.auth_user_id=$2::uuid AND u.status='active' AND s.organization_id=$1::uuid AND s.employment_status='active' " +
      "AND ur.active=true AND r.active=true AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
      "AND (r.organization_id=$1::uuid OR r.organization_id IS NULL) AND p.code=ANY($3::text[]) " +
      "AND (ur.facility_id IS NULL OR ur.facility_id=f.id) " +
      "AND (ur.department_id IS NULL OR EXISTS (SELECT 1 FROM hms.departments sd WHERE sd.id=ur.department_id AND sd.facility_id=f.id))) " +
      "ORDER BY f.name,f.id",
      [auth.organizationId,auth.userId,codes],
    );
    const departments = await client.query(
      "SELECT DISTINCT d.id,d.facility_id,d.name FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id " +
      "WHERE f.organization_id=$1::uuid AND f.active=true AND d.active=true AND EXISTS (" +
      "SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id JOIN hms.role_permissions rp ON rp.role_id=r.id " +
      "JOIN hms.permissions p ON p.id=rp.permission_id JOIN hms.app_users u ON u.id=ur.user_id JOIN hms.staff s ON s.user_id=u.id " +
      "WHERE u.auth_user_id=$2::uuid AND u.status='active' AND s.organization_id=$1::uuid AND s.employment_status='active' " +
      "AND ur.active=true AND r.active=true AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
      "AND (r.organization_id=$1::uuid OR r.organization_id IS NULL) AND p.code=ANY($3::text[]) " +
      "AND (ur.facility_id IS NULL OR ur.facility_id=d.facility_id) AND (ur.department_id IS NULL OR ur.department_id=d.id)) " +
      "ORDER BY d.name,d.id",
      [auth.organizationId,auth.userId,codes],
    );
    return {
      facilities: facilities.rows.map((row) => ({ id: row.id, name: row.name })),
      departments: departments.rows.map((row) => ({ id: row.id, facilityId: row.facility_id, name: row.name })),
      categories: ['it_support','application_problem','account_access','hardware_software','system_problem','general_support'],
      priorities: ['low','normal','high','urgent'],
      statuses: ['open','triaged','assigned','in_progress','waiting','resolved','closed','cancelled'],
      currentStaffId: actor.staffId,
      canCreateWithoutScope,
    };
  });
}

export async function listSupportAssignees(auth: AuthContext, facilityId?: string | null, departmentId?: string | null) {
  return transaction(async (client) => {
    await resolveActor(client, auth);
    const scope = await validateScope(client, auth.organizationId, facilityId, departmentId);
    await requirePermission(client, auth, ['support.assign','support.manage'], scope);
    const result = await client.query(
      "SELECT DISTINCT s.id,coalesce(s.display_name,concat_ws(' ',s.first_name,s.last_name)) AS display_name " +
      "FROM hms.staff s JOIN hms.app_users u ON u.id=s.user_id AND u.status='active' " +
      "WHERE s.organization_id=$1::uuid AND s.employment_status='active' AND EXISTS (" +
      "SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id JOIN hms.role_permissions rp ON rp.role_id=r.id " +
      "JOIN hms.permissions p ON p.id=rp.permission_id WHERE ur.user_id=u.id AND ur.active=true AND r.active=true " +
      "AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
      "AND (r.organization_id=$1::uuid OR r.organization_id IS NULL) AND p.code='support.manage' " +
      "AND (($2::uuid IS NULL AND ur.facility_id IS NULL) OR ($2::uuid IS NOT NULL AND (ur.facility_id IS NULL OR ur.facility_id=$2::uuid))) " +
      "AND (($3::uuid IS NULL AND ur.department_id IS NULL) OR ($3::uuid IS NOT NULL AND (ur.department_id IS NULL OR ur.department_id=$3::uuid)))) " +
      "ORDER BY display_name,s.id",
      [auth.organizationId,scope.facilityId,scope.departmentId],
    );
    return result.rows.map((row) => ({ id: row.id, displayName: row.display_name }));
  });
}

export async function listSupportTickets(auth: AuthContext, rawFilters: unknown) {
  const filters = parseListSupportTicketsInput(rawFilters);
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    const scope = await validateScope(client, auth.organizationId, filters.facilityId, filters.departmentId);
    const allAccess = await hasPermission(client, auth, ['support.read','support.manage'], scope);
    if (!allAccess) await logPermissionDiagnostic(client, auth, ['support.read','support.manage'], scope);
    const params = [
      auth.organizationId,auth.userId,allAccess,scope.facilityId,scope.departmentId,
      filters.status ?? null,filters.priority ?? null,filters.category ?? null,
      filters.assignedStaffId ?? null,filters.search ? '%' + filters.search + '%' : null,
    ];
    const where =
      " WHERE t.organization_id=$1::uuid AND ($4::uuid IS NULL OR t.facility_id=$4::uuid) " +
      "AND ($5::uuid IS NULL OR t.department_id=$5::uuid) AND ($6::text IS NULL OR t.status=$6) " +
      "AND ($7::text IS NULL OR t.priority=$7) AND ($8::text IS NULL OR t.category=$8) " +
      "AND ($9::uuid IS NULL OR t.assigned_staff_id=$9::uuid) AND ($10::text IS NULL OR t.title ILIKE $10 OR t.description ILIKE $10) " +
      "AND ($3::boolean OR (t.requester_user_id=(SELECT u.id FROM hms.app_users u WHERE u.auth_user_id=$2::uuid AND u.status='active') " +
      "AND EXISTS (SELECT 1 FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id JOIN hms.user_roles ur ON ur.user_id=u.id " +
      "JOIN hms.roles r ON r.id=ur.role_id JOIN hms.role_permissions rp ON rp.role_id=r.id " +
      "JOIN hms.permissions p ON p.id=rp.permission_id WHERE u.auth_user_id=$2::uuid AND u.status='active' " +
      "AND s.organization_id=t.organization_id AND s.employment_status='active' AND ur.active=true AND r.active=true " +
      "AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
      "AND (r.organization_id=t.organization_id OR r.organization_id IS NULL) AND p.code='support.create' " +
      "AND ((t.facility_id IS NULL AND ur.facility_id IS NULL) OR (t.facility_id IS NOT NULL AND (ur.facility_id IS NULL OR ur.facility_id=t.facility_id))) " +
      "AND ((t.department_id IS NULL AND ur.department_id IS NULL) OR (t.department_id IS NOT NULL AND (ur.department_id IS NULL OR ur.department_id=t.department_id))))))";
    const count = await client.query<{ total: string }>("SELECT count(*)::text AS total FROM hms.support_tickets t" + where, params);
    const rows = await client.query<TicketRow>(
      ticketSelect + where + " ORDER BY t.created_at DESC,t.id DESC LIMIT $11 OFFSET $12",
      [...params,filters.limit,filters.offset],
    );
    return {
      items: rows.rows.map(toTicket), total: Number(count.rows[0]?.total ?? 0),
      limit: filters.limit, offset: filters.offset, canManageAll: allAccess, currentStaffId: actor.staffId,
    };
  });
}

export async function getSupportTicket(auth: AuthContext, ticketId: string) {
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    const row = await ticketById(client, auth.organizationId, ticketId);
    if (!row) throw new NotFoundError('Support ticket was not found.');
    await assertTicketRead(client, auth, actor, row);
    const scope = { facilityId: row.facility_id, departmentId: row.department_id };
    const manager = await hasPermission(client, auth, ['support.manage'], scope);
    const canWork = manager || row.assigned_staff_id === actor.staffId;
    const capabilities = {
      triage: row.status === 'open' && (manager || await hasPermission(client, auth, ['support.update'], scope)),
      assign: row.status === 'triaged' && (manager || await hasPermission(client, auth, ['support.assign'], scope)),
      reassign: ['assigned','in_progress','waiting'].includes(row.status) && (manager || await hasPermission(client, auth, ['support.assign'], scope)),
      start: row.status === 'assigned' && canWork && (manager || await hasPermission(client, auth, ['support.update'], scope)),
      wait: row.status === 'in_progress' && canWork && (manager || await hasPermission(client, auth, ['support.update'], scope)),
      resume: row.status === 'waiting' && canWork && (manager || await hasPermission(client, auth, ['support.update'], scope)),
      resolve: ['in_progress','waiting'].includes(row.status) && canWork && (manager || await hasPermission(client, auth, ['support.resolve'], scope)),
      close: row.status === 'resolved' && (manager || await hasPermission(client, auth, ['support.close'], scope)),
      cancel: ['open','triaged','assigned'].includes(row.status) && (manager || await hasPermission(client, auth, ['support.update'], scope)),
    };
    return { ...toTicket(row), capabilities };
  });
}

export async function getSupportTicketHistory(auth: AuthContext, ticketId: string) {
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    const row = await ticketById(client, auth.organizationId, ticketId);
    if (!row) throw new NotFoundError('Support ticket was not found.');
    await assertTicketRead(client, auth, actor, row);
    const result = await client.query(
      "SELECT e.id,e.ticket_version AS version,e.action,e.from_status,e.to_status,e.actor_staff_id," +
      "e.previous_assigned_staff_id,e.assigned_staff_id,e.reason,e.occurred_at," +
      "coalesce(a.display_name,concat_ws(' ',a.first_name,a.last_name)) AS actor_name," +
      "coalesce(p.display_name,concat_ws(' ',p.first_name,p.last_name)) AS previous_assignee_name," +
      "coalesce(s.display_name,concat_ws(' ',s.first_name,s.last_name)) AS assignee_name " +
      "FROM hms.support_ticket_events e JOIN hms.staff a ON a.id=e.actor_staff_id AND a.organization_id=e.organization_id " +
      "LEFT JOIN hms.staff p ON p.id=e.previous_assigned_staff_id AND p.organization_id=e.organization_id " +
      "LEFT JOIN hms.staff s ON s.id=e.assigned_staff_id AND s.organization_id=e.organization_id " +
      "WHERE e.organization_id=$1::uuid AND e.ticket_id=$2::uuid ORDER BY e.ticket_version,e.id",
      [auth.organizationId,ticketId],
    );
    return result.rows.map((event) => ({
      id:event.id,version:Number(event.version),action:event.action,fromStatus:event.from_status,toStatus:event.to_status,
      actorStaffId:event.actor_staff_id,actorName:event.actor_name,
      previousAssignedStaffId:event.previous_assigned_staff_id,previousAssigneeName:event.previous_assignee_name,
      assignedStaffId:event.assigned_staff_id,assigneeName:event.assignee_name,reason:event.reason,occurredAt:event.occurred_at,
    }));
  });
}

export async function createSupportTicket(auth: AuthContext, rawInput: unknown, rawKey: string | null) {
  const input: CreateSupportTicketInput = parseCreateSupportTicketInput(rawInput);
  const key = parseSupportIdempotencyKey(rawKey);
  return transaction(async (client) => {
    const actor = await resolveActor(client, auth);
    const scope = await validateScope(client, auth.organizationId, input.facilityId, input.departmentId);
    await requirePermission(client, auth, ['support.create'], scope);
    const request = await beginActionRequest(client, auth, actor, 'ticket:create', key, input);
    if (request.replay) return request.replay;
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO hms.support_tickets (organization_id,facility_id,department_id,requester_user_id,requester_staff_id," +
      "category,priority,title,description,status,source,created_by_user_id,updated_by_user_id) " +
      "VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8,$9,'open','in_app',$4::uuid,$4::uuid) RETURNING id",
      [auth.organizationId,scope.facilityId,scope.departmentId,actor.userId,actor.staffId,
        input.category,input.priority,input.title,input.description],
    );
    const ticketId = inserted.rows[0].id;
    await insertEvent(client, {
      organizationId:auth.organizationId,ticketId,ticketVersion:1,action:'opened',fromStatus:null,toStatus:'open',
      actor,previousAssigneeId:null,assigneeId:null,reason:null,actionRequestId:request.id,
    });
    await writeAuditEvent(client, {
      organizationId:auth.organizationId,authUserId:auth.userId,action:'support.created',
      entityType:'support_ticket',entityId:ticketId,oldValues:null,
      newValues:{status:'open',category:input.category,priority:input.priority,version:1},requestId:request.id,
    });
    const row = await ticketById(client,auth.organizationId,ticketId);
    if (!row) throw new Error('Created Support ticket could not be read in its transaction.');
    const response = toTicket(row);
    await completeActionRequest(client,request.id,response);
    return response;
  });
}

function permissionForAction(action: SupportAction): string[] {
  if (action === 'assign' || action === 'reassign') return ['support.assign','support.manage'];
  if (action === 'resolve') return ['support.resolve','support.manage'];
  if (action === 'close') return ['support.close','support.manage'];
  return ['support.update','support.manage'];
}

function eventAction(action: SupportAction) {
  const names: Record<SupportAction,string> = {
    triage:'triaged',assign:'assigned',reassign:'reassigned',start:'started',
    wait:'waiting',resume:'resumed',resolve:'resolved',close:'closed',cancel:'cancelled',
  };
  return names[action];
}

async function assertAuthorizedAssignee(client: PoolClient, staffId: string, organizationId: string, scope: Scope) {
  const result = await client.query(
    "SELECT 1 FROM hms.staff s JOIN hms.app_users u ON u.id=s.user_id AND u.status='active' " +
    "WHERE s.id=$1::uuid AND s.organization_id=$2::uuid AND s.employment_status='active' AND EXISTS (" +
    "SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id JOIN hms.role_permissions rp ON rp.role_id=r.id " +
    "JOIN hms.permissions p ON p.id=rp.permission_id WHERE ur.user_id=u.id AND ur.active=true AND r.active=true " +
    "AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now()) " +
    "AND (r.organization_id=$2::uuid OR r.organization_id IS NULL) AND p.code='support.manage' " +
    "AND (($3::uuid IS NULL AND ur.facility_id IS NULL) OR ($3::uuid IS NOT NULL AND (ur.facility_id IS NULL OR ur.facility_id=$3::uuid))) " +
    "AND (($4::uuid IS NULL AND ur.department_id IS NULL) OR ($4::uuid IS NOT NULL AND (ur.department_id IS NULL OR ur.department_id=$4::uuid))))",
    [staffId,organizationId,scope.facilityId,scope.departmentId],
  );
  if (!result.rowCount) {
    throw new ValidationError('Choose an active same-organization staff member authorized for Support in this ticket scope.');
  }
}

export async function performSupportAction(
  auth: AuthContext,ticketId: string,action: SupportAction,rawInput: unknown,rawKey: string | null,
) {
  const input: SupportActionInput = parseSupportActionInput(action,rawInput);
  const key = parseSupportIdempotencyKey(rawKey);
  if (!ticketId) throw new ValidationError('A Support ticket identifier is required.');
  return transaction(async (client) => {
    const actor = await resolveActor(client,auth);
    const current = await ticketById(client,auth.organizationId,ticketId,true);
    if (!current) throw new NotFoundError('Support ticket was not found.');
    const scope = { facilityId:current.facility_id,departmentId:current.department_id };
    await requirePermission(client,auth,permissionForAction(action),scope);
    const request = await beginActionRequest(client,auth,actor,'ticket:' + ticketId + ':' + action,key,input);
    if (request.replay) return request.replay;
    if (Number(current.version) !== input.expectedVersion) {
      throw new ConflictError('This Support ticket changed after it was loaded. Refresh it and retry with the current version.');
    }
    if (isSupportTerminal(current.status)) throw new ConflictError('Closed and cancelled Support tickets cannot be changed.');
    let nextStatus: string;
    try { nextStatus = nextSupportStatus(current.status,action); }
    catch { throw new ConflictError('The requested Support action is not allowed from the current ticket state.'); }

    const isWorkAction = ['start','wait','resume','resolve'].includes(action);
    if (isWorkAction && current.assigned_staff_id !== actor.staffId
      && !await hasPermission(client,auth,['support.manage'],scope)) {
      throw new ForbiddenError('Only the assigned Support staff member or a Support manager may perform this work action.');
    }
    let nextAssignee = current.assigned_staff_id;
    if (action === 'assign' || action === 'reassign') {
      if (!input.staffId) throw new ValidationError('A Support assignee is required.');
      await assertAuthorizedAssignee(client,input.staffId,auth.organizationId,scope);
      if (action === 'assign' && current.assigned_staff_id) throw new ConflictError('This Support ticket already has an assignee; use reassign.');
      if (action === 'reassign' && input.staffId === current.assigned_staff_id) throw new ValidationError('Choose a different Support assignee.');
      nextAssignee = input.staffId;
    }
    const reason = input.reason ?? input.resolutionSummary ?? null;
    const update = await client.query(
      "UPDATE hms.support_tickets SET status=$3,assigned_staff_id=$4::uuid," +
      "waiting_reason=CASE WHEN $5='wait' THEN $6 ELSE waiting_reason END," +
      "resolution_summary=CASE WHEN $5='resolve' THEN $7 ELSE resolution_summary END," +
      "cancellation_reason=CASE WHEN $5='cancel' THEN $6 ELSE cancellation_reason END," +
      "resolved_at=CASE WHEN $5='resolve' THEN now() ELSE resolved_at END," +
      "closed_at=CASE WHEN $5='close' THEN now() ELSE closed_at END," +
      "cancelled_at=CASE WHEN $5='cancel' THEN now() ELSE cancelled_at END," +
      "updated_by_user_id=$8::uuid,updated_at=now(),version=version+1 " +
      "WHERE id=$1::uuid AND organization_id=$2::uuid AND version=$9",
      [ticketId,auth.organizationId,nextStatus,nextAssignee,action,input.reason ?? null,
        input.resolutionSummary ?? null,actor.userId,input.expectedVersion],
    );
    if (!update.rowCount) throw new ConflictError('This Support ticket changed after it was loaded. Refresh it and retry.');
    const nextVersion = input.expectedVersion + 1;
    await insertEvent(client, {
      organizationId:auth.organizationId,ticketId,ticketVersion:nextVersion,action:eventAction(action),
      fromStatus:current.status,toStatus:nextStatus,actor,previousAssigneeId:current.assigned_staff_id,
      assigneeId:nextAssignee,reason,actionRequestId:request.id,
    });
    await writeAuditEvent(client, {
      organizationId:auth.organizationId,authUserId:auth.userId,action:'support.' + eventAction(action),
      entityType:'support_ticket',entityId:ticketId,
      oldValues:{status:current.status,assignedStaffId:current.assigned_staff_id,version:Number(current.version)},
      newValues:{status:nextStatus,assignedStaffId:nextAssignee,version:nextVersion},reason:reason ?? undefined,requestId:request.id,
    });
    const row = await ticketById(client,auth.organizationId,ticketId);
    if (!row) throw new Error('Updated Support ticket could not be read in its transaction.');
    const response = toTicket(row);
    await completeActionRequest(client,request.id,response);
    return response;
  });
}
