import type { PoolClient } from 'pg';
import { query, transaction } from '@/lib/database';

export interface AuditWriteInput {
  organizationId: string;
  authUserId: string;
  action: string;
  entityType: string;
  entityId: string;
  patientId?: string;
  encounterId?: string;
  oldValues?: unknown;
  newValues?: unknown;
  reason?: string;
  requestId?: string;
}

/** Write within the caller's transaction so the business change and audit entry stay atomic. */
export async function writeAuditEvent(client: PoolClient, event: AuditWriteInput) {
  const actor = await client.query<{ id: string }>(`
    SELECT u.id
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id
    WHERE u.auth_user_id = $1 AND s.organization_id = $2
    LIMIT 1
  `, [event.authUserId, event.organizationId]);
  const actorId = actor.rows[0]?.id;
  if (!actorId) throw new Error('AUDIT_ACTOR_NOT_FOUND');

  await client.query(`
    INSERT INTO hms.audit_logs (
      organization_id, user_id, patient_id, encounter_id,
      action, entity_type, entity_id, old_values, new_values, reason, request_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)
  `, [
    event.organizationId,
    actorId,
    event.patientId ?? null,
    event.encounterId ?? null,
    event.action,
    event.entityType,
    event.entityId,
    event.oldValues === undefined ? null : JSON.stringify(event.oldValues),
    event.newValues === undefined ? null : JSON.stringify(event.newValues),
    event.reason ?? null,
    event.requestId ?? null,
  ]);
}

/** Resolve the current authenticated app user to its staff identity in this organization. */
export async function resolveActorStaffId(organizationId: string, authUserId: string): Promise<string | null> {
  const result = await query<{ id: string }>(`
    SELECT s.id
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1
    ORDER BY s.updated_at DESC, s.id
    LIMIT 1
  `, [authUserId, organizationId]);
  return result.rows[0]?.id ?? null;
}

/** Record a committed module change for modules whose repositories own their transaction. */
export async function recordAuditEvent(event: AuditWriteInput) {
  await transaction((client) => writeAuditEvent(client, event));
}
