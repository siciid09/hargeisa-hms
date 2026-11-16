import type { AnalyticsPeriod } from './analytics-rules.mjs';
export type AnalyticsSource = {
  key: string;
  category: string;
  label: string;
  permissions: string[];
  from: string;
  organization: string;
  occurredAt: string;
  status: string | null;
  extraBreakdown: string | null;
  amount: string | null;
  currency: string | null;
  dateOnly: boolean;
};
export type AnalyticsQueryRow = { kind: string; label: string | null; value: string; previous_value: string | null; currency: string | null; money_status: string | null; current_amount: string | null; previous_amount: string | null };
export const ANALYTICS_SOURCES: AnalyticsSource[];
export function getAnalyticsSources(permissionCodes?: string[] | Set<string>): AnalyticsSource[];
export function buildAnalyticsSourceQuery(sourceKey: string, organizationId: string, period: AnalyticsPeriod): { sql: string; values: unknown[] };
