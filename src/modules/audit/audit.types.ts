export type AuditRange = 'all' | 'today' | 'yesterday' | 'last7' | 'last30' | 'custom';

export interface AuditFilters {
  search: string | null;
  action: string | null;
  entityType: string | null;
  patientId: string | null;
  from: string | null;
  to: string | null;
  timeZone: string;
}

export interface AuditListItem {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  occurredAt: string;
  actor: {
    name: string | null;
    username: string | null;
    email: string | null;
  } | null;
  reason: string | null;
  href: string | null;
}

export interface AuditDetail extends AuditListItem {
  organizationName: string;
  timeZone: string;
  patientId: string | null;
  encounterId: string | null;
  oldValues: unknown;
  newValues: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}
