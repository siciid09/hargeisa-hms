export const TASK_TYPES: readonly string[];
export const TASK_PRIORITIES: readonly string[];
export const TASK_STATUSES: readonly string[];
export function nextTaskStatus(currentStatus: string, action: string): string;
export function isTerminalTaskStatus(status: string): boolean;
export function stableRequestHash(value: unknown): string;
