import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AuthContext } from '@/lib/auth';
import { transaction } from '@/lib/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { canonicalNotificationPayload } from './notifications.rules.mjs';
import {
  parseCreateNotificationInput,
  parseNotificationId,
  parseNotificationIdempotencyKey,
  type CreateNotificationInput,
  type NotificationListInput,
} from './notifications.validation';

export interface NotificationScope {
  facilityId: string | null;
  departmentId: string | null;
}

interface NotificationDbRow {
  id: string;
  organization_id: string;
  facility_id: string | null;
  recipient_user_id: string;
  recipient_staff_id: string;
  recipient_department_id: string | null;
  notification_type: string;
  title: string;
  body: string;
  priority: string;
  status: 'unread' | 'read';
  read_at: Date | string | null;
  source_domain: string | null;
  source_entity_type: string | null;
  source_entity_id: string | null;
  action_path: string | null;
  action_label: string | null;
  expires_at: Date | string | null;
  created_by_user_id: string | null;
  created_by_staff_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  version: number;
}

export interface NotificationRecord {
  id: string;
  facilityId: string | null;
  recipientDepartmentId: string | null;
  notificationType: string;
  title: string;
  body: string;
  priority: string;
  status: 'unread' | 'read';
  readAt: string | null;
  sourceDomain: string | null;
  sourceEntityType: string | null;
  sourceEntityId: string | null;
  actionPath: string | null;
  actionLabel: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

interface Actor {
  userId: string;
  staffId: string;
}

function mapNotification(row: NotificationDbRow): NotificationRecord {
  const asIso = (value: Date | string | null) => value === null ? null : new Date(value).toISOString();
  return {
    id: row.id,
    facilityId: row.facility_id,
    recipientDepartmentId: row.recipient_department_id,
    notificationType: row.notification_type,
    title: row.title,
    body: row.body,
    priority: row.priority,
    status: row.status,
    readAt: asIso(row.read_at),
    sourceDomain: row.source_domain,
    sourceEntityType: row.source_entity_type,
    sourceEntityId: row.source_entity_id,
    actionPath: row.action_path,
    actionLabel: row.action_label,
    expiresAt: asIso(row.expires_at),
    createdAt: asIso(row.created_at)!,
    updatedAt: asIso(row.updated_at)!,
    version: row.version,
  };
}

async function actorFor(client: PoolClient, organizationId: string, authUserId: string): Promise<Actor> {
  const result = await client.query<{ user_id: string; staff_id: string }>(`
    SELECT u.id AS user_id, s.id AS staff_id
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1 AND u.status = 'active'
      AND s.employment_status = 'active'
      AND (s.termination_date IS NULL OR s.termination_date > current_date)
    ORDER BY s.updated_at DESC, s.id
    LIMIT 1
  `, [authUserId, organizationId]);
  if (!result.rows[0]) throw new ForbiddenError('Your account must be linked to active staff in this organization.');
  return { userId: result.rows[0].user_id, staffId: result.rows[0].staff_id };
}

async function appUserForAuth(client: PoolClient, organizationId: string, authUserId: string) {
  const actor = await actorFor(client, organizationId, authUserId);
  return actor.userId;
}

async function ensureRecipient(client: PoolClient, organizationId: string, recipientUserId: string) {
  const result = await client.query<{ user_id: string; staff_id: string }>(`
    SELECT u.id AS user_id, s.id AS staff_id
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.id = $1 AND u.status = 'active' AND s.employment_status = 'active'
      AND (s.termination_date IS NULL OR s.termination_date > current_date)
    LIMIT 1
  `, [recipientUserId, organizationId]);
  if (!result.rows[0]) throw new ValidationError('Recipient must be an active account linked to staff in this organization.');
  return result.rows[0];
}

async function ensureScope(client: PoolClient, organizationId: string, recipientStaffId: string, input: CreateNotificationInput) {
  if (input.facilityId) {
    const facility = await client.query(`
      SELECT 1 FROM hms.facilities
      WHERE id = $1 AND organization_id = $2 AND active = true
    `, [input.facilityId, organizationId]);
    if (!facility.rowCount) throw new ValidationError('Facility must be active in the authenticated organization.');
  }
  if (input.departmentId) {
    const department = await client.query(`
      SELECT d.id
      FROM hms.departments d
      INNER JOIN hms.facilities f ON f.id = d.facility_id
      WHERE d.id = $1 AND d.facility_id = $2 AND f.organization_id = $3
        AND d.active = true AND f.active = true
    `, [input.departmentId, input.facilityId, organizationId]);
    if (!department.rowCount) throw new ValidationError('Department must be active in the selected facility and organization.');
    const assignment = await client.query(`
      SELECT 1 FROM hms.staff_department_assignments
      WHERE staff_id = $1 AND department_id = $2 AND active = true
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at > now())
      LIMIT 1
    `, [recipientStaffId, input.departmentId]);
    if (!assignment.rowCount) throw new ValidationError('Recipient must have an active assignment to the selected department.');
  }
}

async function startCreateRequest(
  client: PoolClient,
  organizationId: string,
  actor: Actor,
  idempotencyKey: string,
  requestHash: string,
) {
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO hms.notifications_action_requests
      (organization_id, actor_user_id, actor_staff_id, operation, idempotency_key, request_hash)
    VALUES ($1, $2, $3, 'create', $4, $5)
    ON CONFLICT (organization_id, actor_user_id, operation, idempotency_key) DO NOTHING
    RETURNING id
  `, [organizationId, actor.userId, actor.staffId, idempotencyKey, requestHash]);
  if (inserted.rows[0]) return { id: inserted.rows[0].id, replay: false as const, outcome: null };

  const previous = await client.query<{ id: string; request_hash: string; status: string; outcome: NotificationRecord | null }>(`
    SELECT id, request_hash, status, outcome
    FROM hms.notifications_action_requests
    WHERE organization_id = $1 AND actor_user_id = $2 AND operation = 'create' AND idempotency_key = $3
    FOR UPDATE
  `, [organizationId, actor.userId, idempotencyKey]);
  const row = previous.rows[0];
  if (!row) throw new ConflictError('The notification request is being processed; retry with the same Idempotency-Key.');
  if (row.request_hash !== requestHash) throw new ConflictError('Idempotency-Key was already used for a different notification.');
  if (row.status !== 'completed' || !row.outcome) throw new ConflictError('The notification request is still pending; retry with the same Idempotency-Key.');
  return { id: row.id, replay: true as const, outcome: row.outcome };
}

export async function createNotification(auth: AuthContext, inputValue: unknown, idempotencyKeyValue: unknown) {
  let input: CreateNotificationInput;
  let idempotencyKey: string;
  try {
    input = parseCreateNotificationInput(inputValue);
    idempotencyKey = parseNotificationIdempotencyKey(idempotencyKeyValue);
  } catch (error) {
    if (error instanceof Error && error.name === 'NotificationInputError') throw new ValidationError(error.message);
    throw error;
  }
  const requestHash = createHash('sha256').update(canonicalNotificationPayload(input)).digest('hex');

  return transaction(async (client) => {
    const actor = await actorFor(client, auth.organizationId, auth.userId);
    const action = await startCreateRequest(client, auth.organizationId, actor, idempotencyKey, requestHash);
    if (action.replay) return { notification: action.outcome!, replayed: true };

    const recipient = await ensureRecipient(client, auth.organizationId, input.recipientUserId);
    await ensureScope(client, auth.organizationId, recipient.staff_id, input);
    const inserted = await client.query<NotificationDbRow>(`
      INSERT INTO hms.notifications (
        organization_id, facility_id, recipient_user_id, recipient_staff_id, recipient_department_id,
        notification_type, title, body, priority, channel, status, read_at,
        source_domain, source_entity_type, source_entity_id, action_path, action_label, expires_at,
        created_by_user_id, created_by_staff_id, metadata
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,'in_app','unread',NULL,
        $10,$11,$12,$13,$14,$15,$16,$17,'{}'::jsonb
      ) RETURNING *
    `, [
      auth.organizationId,
      input.facilityId,
      recipient.user_id,
      recipient.staff_id,
      input.departmentId,
      input.notificationType,
      input.title,
      input.body,
      input.priority,
      input.sourceDomain,
      input.sourceEntityType,
      input.sourceEntityId,
      input.actionPath,
      input.actionLabel,
      input.expiresAt,
      actor.userId,
      actor.staffId,
    ]);
    const row = inserted.rows[0];
    const notification = mapNotification(row);
    await writeAuditEvent(client, {
      organizationId: auth.organizationId,
      authUserId: auth.userId,
      action: 'notification.created',
      entityType: 'notification',
      entityId: row.id,
      newValues: {
        recipientUserId: recipient.user_id,
        recipientStaffId: recipient.staff_id,
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        notificationType: input.notificationType,
        priority: input.priority,
        status: 'unread',
        sourceDomain: input.sourceDomain,
        sourceEntityType: input.sourceEntityType,
        sourceEntityId: input.sourceEntityId,
      },
      requestId: action.id,
    });
    await client.query(`
      UPDATE hms.notifications_action_requests
      SET status = 'completed', outcome = $2::jsonb, resource_id = $3, completed_at = now()
      WHERE id = $1 AND status = 'pending'
    `, [action.id, JSON.stringify(notification), row.id]);
    return { notification, replayed: false };
  });
}

export async function listNotificationScopeCandidates(auth: AuthContext): Promise<NotificationScope[]> {
  return transaction(async (client) => {
    const userId = await appUserForAuth(client, auth.organizationId, auth.userId);
    const result = await client.query<{
      facility_id: string | null;
      recipient_department_id: string | null;
    }>(`
      SELECT DISTINCT facility_id, recipient_department_id
      FROM hms.notifications
      WHERE organization_id = $1 AND recipient_user_id = $2
        AND status IN ('unread','read') AND (expires_at IS NULL OR expires_at > now())
      ORDER BY facility_id NULLS FIRST, recipient_department_id NULLS FIRST
      LIMIT 500
    `, [auth.organizationId, userId]);
    return result.rows.map((row) => ({ facilityId: row.facility_id, departmentId: row.recipient_department_id }));
  });
}

function scopeJson(scopes: NotificationScope[]) {
  return JSON.stringify(scopes.map((scope) => ({
    facility_id: scope.facilityId,
    department_id: scope.departmentId,
  })));
}

export async function listNotifications(
  auth: AuthContext,
  scopes: NotificationScope[],
  input: NotificationListInput,
) {
  return transaction(async (client) => {
    const userId = await appUserForAuth(client, auth.organizationId, auth.userId);
    const scopesValue = scopeJson(scopes);
    const filter = `EXISTS (
      SELECT 1 FROM jsonb_to_recordset($3::jsonb) AS scope(facility_id uuid, department_id uuid)
      WHERE n.facility_id IS NOT DISTINCT FROM scope.facility_id
        AND n.recipient_department_id IS NOT DISTINCT FROM scope.department_id
    )`;
    const count = await client.query<{ total: string; unread: string }>(`
      SELECT count(*) FILTER (WHERE $4::text IS NULL OR n.status = $4)::text AS total,
        count(*) FILTER (WHERE n.status = 'unread')::text AS unread
      FROM hms.notifications n
      WHERE n.organization_id = $1 AND n.recipient_user_id = $2
        AND n.status IN ('unread','read') AND (n.expires_at IS NULL OR n.expires_at > now())
        AND ${filter}
    `, [auth.organizationId, userId, scopesValue, input.status]);
    const rows = await client.query<NotificationDbRow>(`
      SELECT n.id, n.organization_id, n.facility_id, n.recipient_user_id, n.recipient_staff_id,
        n.recipient_department_id, n.notification_type, n.title, n.body, n.priority, n.status,
        n.read_at, n.source_domain, n.source_entity_type, n.source_entity_id, n.action_path,
        n.action_label, n.expires_at, n.created_by_user_id, n.created_by_staff_id,
        n.created_at, n.updated_at, n.version
      FROM hms.notifications n
      WHERE n.organization_id = $1 AND n.recipient_user_id = $2
        AND n.status IN ('unread','read') AND (n.expires_at IS NULL OR n.expires_at > now())
        AND ${filter}
        AND ($4::text IS NULL OR n.status = $4)
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $5 OFFSET $6
    `, [auth.organizationId, userId, scopesValue, input.status, input.limit, input.offset]);
    const countRow = count.rows[0];
    return {
      items: rows.rows.map(mapNotification),
      total: Number(countRow?.total ?? 0),
      unreadCount: Number(countRow?.unread ?? 0),
    };
  });
}

export async function unreadNotificationCount(auth: AuthContext, scopes: NotificationScope[]) {
  return transaction(async (client) => {
    const userId = await appUserForAuth(client, auth.organizationId, auth.userId);
    const result = await client.query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM hms.notifications n
      WHERE n.organization_id = $1 AND n.recipient_user_id = $2 AND n.status = 'unread'
        AND (n.expires_at IS NULL OR n.expires_at > now())
        AND EXISTS (
          SELECT 1 FROM jsonb_to_recordset($3::jsonb) AS scope(facility_id uuid, department_id uuid)
          WHERE n.facility_id IS NOT DISTINCT FROM scope.facility_id
            AND n.recipient_department_id IS NOT DISTINCT FROM scope.department_id
        )
    `, [auth.organizationId, userId, scopeJson(scopes)]);
    return Number(result.rows[0]?.count ?? 0);
  });
}

export async function getNotificationScope(auth: AuthContext, idValue: string): Promise<NotificationScope | null> {
  const notificationId = parseNotificationId(idValue);
  return transaction(async (client) => {
    const userId = await appUserForAuth(client, auth.organizationId, auth.userId);
    const result = await client.query<{ facility_id: string | null; recipient_department_id: string | null }>(`
      SELECT facility_id, recipient_department_id
      FROM hms.notifications
      WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3
        AND status IN ('unread','read') AND (expires_at IS NULL OR expires_at > now())
    `, [notificationId, auth.organizationId, userId]);
    const row = result.rows[0];
    return row ? { facilityId: row.facility_id, departmentId: row.recipient_department_id } : null;
  });
}

export async function getNotification(auth: AuthContext, idValue: string): Promise<NotificationRecord> {
  const notificationId = parseNotificationId(idValue);
  return transaction(async (client) => {
    const userId = await appUserForAuth(client, auth.organizationId, auth.userId);
    const result = await client.query<NotificationDbRow>(`
      SELECT id, organization_id, facility_id, recipient_user_id, recipient_staff_id,
        recipient_department_id, notification_type, title, body, priority, status, read_at,
        source_domain, source_entity_type, source_entity_id, action_path, action_label,
        expires_at, created_by_user_id, created_by_staff_id, created_at, updated_at, version
      FROM hms.notifications
      WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3
        AND status IN ('unread','read') AND (expires_at IS NULL OR expires_at > now())
    `, [notificationId, auth.organizationId, userId]);
    if (!result.rows[0]) throw new NotFoundError('Notification was not found.');
    return mapNotification(result.rows[0]);
  });
}

export async function markNotificationRead(auth: AuthContext, idValue: string): Promise<NotificationRecord> {
  const notificationId = parseNotificationId(idValue);
  return transaction(async (client) => {
    const actor = await actorFor(client, auth.organizationId, auth.userId);
    const existing = await client.query<NotificationDbRow>(`
      SELECT id, organization_id, facility_id, recipient_user_id, recipient_staff_id,
        recipient_department_id, notification_type, title, body, priority, status, read_at,
        source_domain, source_entity_type, source_entity_id, action_path, action_label,
        expires_at, created_by_user_id, created_by_staff_id, created_at, updated_at, version
      FROM hms.notifications
      WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3
        AND status IN ('unread','read') AND (expires_at IS NULL OR expires_at > now())
      FOR UPDATE
    `, [notificationId, auth.organizationId, actor.userId]);
    const row = existing.rows[0];
    if (!row) throw new NotFoundError('Notification was not found.');
    if (row.status === 'read') return mapNotification(row);

    const updated = await client.query<NotificationDbRow>(`
      UPDATE hms.notifications
      SET status = 'read', read_at = now(), updated_at = now(), version = version + 1
      WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3 AND status = 'unread'
      RETURNING id, organization_id, facility_id, recipient_user_id, recipient_staff_id,
        recipient_department_id, notification_type, title, body, priority, status, read_at,
        source_domain, source_entity_type, source_entity_id, action_path, action_label,
        expires_at, created_by_user_id, created_by_staff_id, created_at, updated_at, version
    `, [notificationId, auth.organizationId, actor.userId]);
    if (!updated.rows[0]) throw new ConflictError('Notification state changed. Refresh the notification before retrying.');
    const after = updated.rows[0];
    await writeAuditEvent(client, {
      organizationId: auth.organizationId,
      authUserId: auth.userId,
      action: 'notification.read',
      entityType: 'notification',
      entityId: notificationId,
      oldValues: { status: 'unread', version: row.version },
      newValues: { status: 'read', readAt: new Date(after.read_at!).toISOString(), version: after.version },
    });
    return mapNotification(after);
  });
}
