import type { ReportDefinition } from './report-rules.mjs';

export type BuiltReportQuery = { sql: string; values: unknown[]; orderBy: string };
export function buildReportQuery(
  definition: ReportDefinition,
  organizationId: string,
  filters: Record<string, string | number>,
): BuiltReportQuery;
