import { query } from '@/lib/database';
import type { AuditDetail, AuditFilters, AuditListItem } from './audit.types';

interface AuditRow {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  occurred_at: Date | string;
  user_id: string | null;
  username: string | null;
  email: string | null;
  actor_name: string | null;
  reason: string | null;
  old_values?: unknown;
  new_values?: unknown;
  patient_id?: string | null;
  encounter_id?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  request_id?: string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapListItem(row: AuditRow, href: string | null): AuditListItem {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    occurredAt: iso(row.occurred_at),
    actor: row.user_id ? {
      name: row.actor_name,
      username: row.username,
      email: row.email,
    } : null,
    reason: row.reason?.slice(0, 4000) ?? null,
    href,
  };
}

const actorJoin = `
  LEFT JOIN hms.app_users u ON u.id = al.user_id
  LEFT JOIN LATERAL (
    SELECT display_name, first_name, middle_name, last_name
    FROM hms.staff
    WHERE user_id = al.user_id AND organization_id = al.organization_id
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  ) s ON true
`;

const actorName = `COALESCE(
  NULLIF(BTRIM(s.display_name), ''),
  NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), ''),
  NULLIF(BTRIM(u.username), '')
)`;

function buildWhere(organizationId: string, filters: AuditFilters) {
  const values: unknown[] = [organizationId, filters.search ? `%${filters.search}%` : null, filters.action, filters.entityType, filters.from, filters.to, filters.timeZone, filters.patientId];
  const where = `
    al.organization_id = $1
    AND ($2::text IS NULL OR (
      al.action ILIKE $2
      OR COALESCE(al.entity_type, '') ILIKE $2
      OR COALESCE(al.entity_id::text, '') ILIKE $2
      OR COALESCE(u.username, '') ILIKE $2
      OR COALESCE(u.email, '') ILIKE $2
      OR ${actorName} ILIKE $2
      OR COALESCE(al.reason, '') ILIKE $2
    ))
    AND ($3::text IS NULL OR al.action = $3)
    AND ($4::text IS NULL OR al.entity_type = $4)
    AND ($5::date IS NULL OR al.occurred_at >= ($5::date::timestamp AT TIME ZONE $7))
    AND ($6::date IS NULL OR al.occurred_at < (($6::date + 1)::timestamp AT TIME ZONE $7))
    AND ($8::uuid IS NULL OR al.patient_id = $8::uuid)
  `;
  return { values, where };
}

export async function findAuditPage(
  organizationId: string,
  filters: AuditFilters,
  page: number,
  pageSize: number,
  links: { patients: boolean; appointments: boolean; staff: boolean },
  includeFacets: boolean,
) {
  const { values, where } = buildWhere(organizationId, filters);
  const offset = (page - 1) * pageSize;
  const [rowsResult, countResult, actionsResult, entitiesResult] = await Promise.all([
    query<AuditRow>(`
      SELECT al.id::text, al.action, al.entity_type, al.entity_id::text, al.occurred_at,
        al.user_id::text, u.username, u.email, ${actorName} AS actor_name, al.reason
      FROM hms.audit_logs al
      ${actorJoin}
      WHERE ${where}
      ORDER BY al.occurred_at DESC, al.id DESC
      LIMIT $9 OFFSET $10
    `, [...values, pageSize, offset]),
    query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM hms.audit_logs al
      ${actorJoin}
      WHERE ${where}
    `, values),
    includeFacets ? query<{ action: string }>(`
      SELECT DISTINCT action FROM hms.audit_logs
      WHERE organization_id = $1 AND action IS NOT NULL
      ORDER BY action LIMIT 100
    `, [organizationId]) : Promise.resolve({ rows: [] as { action: string }[] }),
    includeFacets ? query<{ entity_type: string }>(`
      SELECT DISTINCT entity_type FROM hms.audit_logs
      WHERE organization_id = $1 AND entity_type IS NOT NULL
      ORDER BY entity_type LIMIT 100
    `, [organizationId]) : Promise.resolve({ rows: [] as { entity_type: string }[] }),
  ]);

  return {
    records: rowsResult.rows.map((row) => mapListItem(row, relatedHref(row.entity_type, row.entity_id, links))),
    total: Number(countResult.rows[0]?.total ?? 0),
    actions: actionsResult.rows.map((row) => row.action),
    entityTypes: entitiesResult.rows.map((row) => row.entity_type),
  };
}

export async function findAuditDetail(organizationId: string, auditId: string, organizationName: string, timeZone: string, links: { patients: boolean; appointments: boolean; staff: boolean }): Promise<AuditDetail | null> {
  const result = await query<AuditRow>(`
    SELECT al.id::text, al.action, al.entity_type, al.entity_id::text, al.occurred_at,
      al.user_id::text, u.username, u.email, ${actorName} AS actor_name, al.reason,
      al.patient_id::text, al.encounter_id::text, al.old_values, al.new_values,
      al.ip_address::text, al.user_agent, al.request_id
    FROM hms.audit_logs al
    ${actorJoin}
    WHERE al.organization_id = $1 AND al.id = $2::bigint
    LIMIT 1
  `, [organizationId, auditId]);
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...mapListItem(row, relatedHref(row.entity_type, row.entity_id, links)),
    organizationName,
    timeZone,
    patientId: row.patient_id ?? null,
    encounterId: row.encounter_id ?? null,
    oldValues: row.old_values ?? null,
    newValues: row.new_values ?? null,
    ipAddress: row.ip_address ?? null,
    userAgent: row.user_agent?.slice(0, 512) ?? null,
    requestId: row.request_id?.slice(0, 256) ?? null,
  };
}

function relatedHref(entityType: string | null, entityId: string | null, links: { patients: boolean; appointments: boolean; staff: boolean }) {
  if (!entityType || !entityId) return null;
  const id = encodeURIComponent(entityId);
  switch (entityType.toLowerCase()) {
    case 'patients': return links.patients ? `/patients/${id}` : null;
    case 'appointments': return links.appointments ? `/appointments?appointmentId=${id}` : null;
    case 'staff': return links.staff ? `/staff/${id}` : null;
    default: return null;
  }
}
