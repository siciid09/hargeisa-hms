import type { AuthContext } from '@/lib/auth';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { findOrganizationTimeZone } from '@/modules/dashboard/dashboard.repository';
import { getUnscopedPermissionCodes } from '@/modules/rbac/authorization.service';
import { findAuditDetail, findAuditPage } from './audit.repository';
import type { AuditFilters, AuditRange } from './audit.types';

const MAX_BIGINT = '9223372036854775807';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function isDateKey(value: string | null): value is string {
  if (!value || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftDateKey(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function localDateKey(timeZone: string, now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (key: string) => parts.find((part) => part.type === key)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function resolveDateRange(range: AuditRange, from: string | null, to: string | null, timeZone: string): { from: string | null; to: string | null } {
  if (range === 'all') return { from: null, to: null };
  if (range === 'custom') {
    if (!isDateKey(from) || !isDateKey(to)) throw new ValidationError('Choose a valid start and end date.');
    if (from > to) throw new ValidationError('The start date must be on or before the end date.');
    return { from, to };
  }
  const today = localDateKey(timeZone, new Date());
  if (range === 'today') return { from: today, to: today };
  if (range === 'yesterday') {
    const yesterday = shiftDateKey(today, -1);
    return { from: yesterday, to: yesterday };
  }
  if (range === 'last7') return { from: shiftDateKey(today, -6), to: today };
  if (range === 'last30') return { from: shiftDateKey(today, -29), to: today };
  throw new ValidationError('The selected date range is not supported.');
}

function rangeValue(value: string | null): AuditRange {
  if (value === null || value === '') return 'all';
  if (['all', 'today', 'yesterday', 'last7', 'last30', 'custom'].includes(value)) return value as AuditRange;
  throw new ValidationError('The selected date range is not supported.');
}

function parsePage(value: string | null) {
  if (!value) return 1;
  if (!/^\d+$/.test(value)) throw new ValidationError('Page must be a positive whole number.');
  const page = Number(value);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new ValidationError('Page is outside the supported range.');
  return page;
}

function permissions(auth: AuthContext) {
  return getUnscopedPermissionCodes(auth).then((codes) => {
    const granted = new Set(codes);
    return {
      patients: granted.has(PERMISSIONS.PATIENTS.READ),
      appointments: granted.has(PERMISSIONS.APPOINTMENTS.READ),
      staff: granted.has(PERMISSIONS.STAFF.READ),
    };
  });
}

export async function getAuditActivity(auth: AuthContext, params: URLSearchParams) {
  const timeZone = await findOrganizationTimeZoneSafe(auth.organizationId);
  let rawSearch = params.get('q')?.trim() ?? '';
  if (rawSearch.length > 160) throw new ValidationError('Search text must be 160 characters or fewer.');
  if (!rawSearch) rawSearch = '';
  const action = params.get('action') || null;
  const entityType = params.get('entityType') || null;
  if (action && action.length > 120) throw new ValidationError('The selected action is invalid.');
  if (entityType && entityType.length > 120) throw new ValidationError('The selected resource is invalid.');
  const range = rangeValue(params.get('range'));
  const dates = resolveDateRange(range, params.get('from'), params.get('to'), timeZone);
  const page = parsePage(params.get('page'));
  const pageSizeValue = params.get('pageSize') ?? params.get('limit');
  const pageSize = pageSizeValue === null ? 25 : Number(pageSizeValue);
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new ValidationError('Page size must be between 1 and 100.');
  const links = await permissions(auth);
  const patientId = params.get('patientId') || null;
  if (patientId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(patientId)) throw new ValidationError('The patient filter is invalid.');
  if (patientId && !links.patients) throw new ForbiddenError('Patient access is required to view patient audit activity.');
  const filters: AuditFilters = { search: rawSearch || null, action, entityType, patientId, ...dates, timeZone };
  const includeFacets = params.get('includeFacets') === 'true';
  const result = await findAuditPage(auth.organizationId, filters, page, pageSize, links, includeFacets);
  return {
    ...result,
    page,
    pageSize,
    totalPages: Math.ceil(result.total / pageSize),
    timeZone,
    organization: { name: auth.organizationName },
  };
}

export async function getAuditEvent(auth: AuthContext, auditId: string) {
  if (!/^\d{1,19}$/.test(auditId) || (auditId.length === 19 && auditId > MAX_BIGINT)) throw new ValidationError('Audit event ID is invalid.');
  const [links, timeZone] = await Promise.all([permissions(auth), findOrganizationTimeZoneSafe(auth.organizationId)]);
  const detail = await findAuditDetail(auth.organizationId, auditId, auth.organizationName, timeZone, links);
  if (!detail) throw new NotFoundError('Audit event was not found.');
  return {
    ...detail,
    oldValues: redactSensitiveValues(detail.oldValues),
    newValues: redactSensitiveValues(detail.newValues),
  };
}

function redactSensitiveValues(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactSensitiveValues(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 100).map(([key, child]) => {
      if (/(password|token|secret|credential|authorization|cookie|api.?key|private.?key|refresh|session)/i.test(key)) return [key, '[REDACTED]'];
      return [key, redactSensitiveValues(child, depth + 1)];
    }));
  }
  if (typeof value === 'string' && value.length > 4000) return `${value.slice(0, 4000)}… [TRUNCATED]`;
  return value;
}

const findOrganizationTimeZoneSafe = findOrganizationTimeZone;
