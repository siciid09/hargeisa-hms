export const EQUIPMENT_STATES: readonly string[];
export const WORK_ORDER_STATES: readonly string[];
export function resolveAssetTransition(current: string, action: string, input?: Record<string, unknown>): string;
export function resolveWorkOrderTransition(current: string, action: string, input?: Record<string, unknown>): { status: string; permission: string; decision?: string };
export function isAssignableWorkOrder(status: string): boolean;
export function isTerminalWorkOrder(status: string): boolean;
export function stableRequestHash(value: unknown): string;
