export type ReportColumn = [key: string, label: string];
export type ReportDefinition = {
  category: string;
  type: string;
  title: string;
  requiredPermissions: string[];
  filters: string[];
  columns: ReportColumn[];
};

export const REPORT_DEFINITIONS: ReportDefinition[];
export function reportsForPermissionSet(permissionCodes?: string[] | Set<string>): ReportDefinition[];
export function hasReportPermission(definition: ReportDefinition | null | undefined, permissionCodes?: string[] | Set<string>): boolean;
export function findReportDefinition(category: string, type: string): ReportDefinition | null;
export function parseReportFilters(params: URLSearchParams, definition: ReportDefinition, options?: { exportMode?: boolean; today?: Date }): Record<string, string | number>;
export function csvCell(value: unknown): string;
export function toCsv(columns: ReportColumn[], rows: Record<string, unknown>[]): string;
