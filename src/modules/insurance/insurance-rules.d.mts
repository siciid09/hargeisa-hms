export function pageValues(params: URLSearchParams): { limit: number; offset: number; search: string };
export function assertAllowedFields(input: Record<string, unknown>, allowed: string[]): void;
export function parseAmount(value: unknown, label?: string, optional?: boolean): string | null;
export function parsePercent(value: unknown, label?: string, optional?: boolean): string | null;
export function parseIsoDate(value: unknown, label: string, optional?: boolean): string | null;
export function effectivePolicyStatus(status: string, effectiveFrom: string | null, effectiveTo: string | null, today: string): string;
export function claimTransition(status: string, action: string): string;
