import { randomUUID } from 'node:crypto';
import type { AuthContext } from '@/lib/auth';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { query, transaction } from '@/lib/database';
import { getUnscopedPermissionCodes } from '@/modules/rbac/authorization.service';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { buildReportQuery } from './report-query.mjs';

type ReportFilters = Record<string, string | number>;
type ReportRow = Record<string, unknown>;

import {
  findReportDefinition, hasReportPermission, parseReportFilters, reportsForPermissionSet, toCsv,
  type ReportDefinition,
} from './report-rules.mjs';

const categoryNames: Record<string, string> = {
  patients: 'Patients', appointments: 'Appointments', admissions: 'Admissions', clinical: 'Clinical activity',
  pharmacy: 'Pharmacy', laboratory: 'Laboratory', radiology: 'Radiology', nursing: 'Nursing', billing: 'Billing and payments',
  insurance: 'Insurance', expenses: 'Expenses', procurement: 'Procurement', inventory: 'Inventory', suppliers: 'Suppliers',
};

function allowedDefinition(category: string, type: string, grants: Set<string>) {
  const definition = findReportDefinition(category, type);
  if (!definition) throw new NotFoundError('Report type is not available.');
  if (!hasReportPermission(definition, grants)) throw new ForbiddenError('You do not have permission to access this report.');
  return definition;
}

function parseFilters(params: URLSearchParams, definition: ReportDefinition, exportMode = false) {
  try {
    return parseReportFilters(params, definition, { exportMode });
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : 'Report filters are invalid.');
  }
}

async function runRows(
  executor: { query: (text: string, values?: unknown[]) => Promise<{ rows: ReportRow[] }> },
  definition: ReportDefinition,
  organizationId: string,
  filters: ReportFilters,
  page: boolean,
) {
  const built = buildReportQuery(definition, organizationId, filters);
  const countResult = await executor.query(`SELECT count(*)::int AS total FROM (${built.sql}) report_rows`, built.values);
  const total = countResult.rows[0]?.total as number ?? 0;
  const values = [...built.values];
  let dataSql = `${built.sql} ORDER BY ${built.orderBy}`;
  if (page) {
    const limit = Number(filters.limit);
    const offset = Number(filters.offset);
    dataSql += ` LIMIT $${values.push(limit)} OFFSET $${values.push(offset)}`;
  } else {
    dataSql += ` LIMIT $${values.push(5001)}`;
  }
  const data = await executor.query(dataSql, values);
  return { items: data.rows, total };
}

export async function getReportsCatalog(auth: AuthContext) {
  const grants = new Set(await getUnscopedPermissionCodes(auth));
  const accessible = reportsForPermissionSet(grants);
  if (!accessible.length) throw new ForbiddenError('Your role does not have access to any Reports category.');
  const groups = new Map<string, { id: string; name: string; reports: Array<{ type: string; title: string; filters: string[]; columns: Array<{ key: string; label: string }> }> }>();
  for (const item of accessible) {
    let group = groups.get(item.category);
    if (!group) {
      group = { id: item.category, name: categoryNames[item.category] ?? item.category, reports: [] };
      groups.set(item.category, group);
    }
    group.reports.push({ type: item.type, title: item.title, filters: item.filters, columns: item.columns.map(([key, label]) => ({ key, label })) });
  }
  // A report's source-domain read grant also gates exporting that same, reduced report.
  // This avoids introducing a broad export role that could bypass category permissions.
  return { organization: auth.organizationName, categories: [...groups.values()], canExport: accessible.length > 0 };
}

export async function getReportData(auth: AuthContext, category: string, type: string, params: URLSearchParams) {
  const grants = new Set(await getUnscopedPermissionCodes(auth));
  const definition = allowedDefinition(category, type, grants);
  const filters = parseFilters(params, definition);
  const result = await runRows({ query }, definition, auth.organizationId, filters, true);
  return {
    category, type, title: definition.title, columns: definition.columns.map(([key, label]) => ({ key, label })),
    filters: Object.fromEntries(Object.entries(filters).filter(([key]) => !['limit', 'offset'].includes(key))),
    summary: [{ label: 'Matching rows', value: result.total }],
    items: result.items, total: result.total, limit: filters.limit, offset: filters.offset,
  };
}

export async function exportReportCsv(auth: AuthContext, category: string, type: string, params: URLSearchParams, requestId?: string | null) {
  const grants = new Set(await getUnscopedPermissionCodes(auth));
  const definition = allowedDefinition(category, type, grants);
  const filters = parseFilters(params, definition, true);
  const exportId = randomUUID();
  const result = await transaction(async (client) => {
    const rows = await runRows(client, definition, auth.organizationId, filters, false);
    if (rows.total > 5000 || rows.items.length > 5000) throw new ValidationError('This report exceeds the 5,000 row export limit. Narrow the filters and try again.');
    await writeAuditEvent(client, {
      organizationId: auth.organizationId,
      authUserId: auth.userId,
      action: 'reports.exported',
      entityType: 'report_export',
      entityId: exportId,
      requestId: requestId ? requestId.slice(0, 120) : undefined,
      newValues: { category, reportType: type, rowCount: rows.total, filters: Object.fromEntries(Object.entries(filters).filter(([key]) => !['limit', 'offset'].includes(key))) },
    });
    return rows.items;
  });
  const csv = toCsv(definition.columns, result);
  return { csv, filename: `hms-${category}-${type}-${String(filters.from ?? 'current')}-${String(filters.to ?? 'current')}.csv`, rowCount: result.length };
}

