export const SUPPORT_CATEGORIES: readonly [
  'it_support', 'application_problem', 'account_access', 'hardware_software', 'system_problem', 'general_support',
];
export const SUPPORT_PRIORITIES: readonly ['low', 'normal', 'high', 'urgent'];
export const SUPPORT_STATUSES: readonly [
  'open', 'triaged', 'assigned', 'in_progress', 'waiting', 'resolved', 'closed', 'cancelled',
];
export function nextSupportStatus(status: string, action: string): string;
export function canonicalize(value: unknown): unknown;
export function stableSupportRequestHash(value: unknown): string;
export function isSupportTerminal(status: string): boolean;
