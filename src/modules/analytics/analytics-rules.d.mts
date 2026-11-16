export type AnalyticsGranularity = 'day' | 'week' | 'month';
export type AnalyticsPeriod = {
  range: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  dayCount: number;
  granularity: AnalyticsGranularity;
  timeZone: string;
};
export function parseAnalyticsFilters(params: URLSearchParams, options?: { now?: Date; timeZone?: string }): AnalyticsPeriod;
export function completeAnalyticsTrend(rows: Array<{ date: string; value: string }>, from: string, to: string, granularity: AnalyticsGranularity): Array<{ date: string; value: string }>;
export function validAnalyticsSourceKey(key: string, sourceKeys: string[]): boolean;
