import { createHash } from 'node:crypto';

export const SUPPORT_CATEGORIES = Object.freeze([
  'it_support',
  'application_problem',
  'account_access',
  'hardware_software',
  'system_problem',
  'general_support',
]);

export const SUPPORT_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'urgent']);

export const SUPPORT_STATUSES = Object.freeze([
  'open', 'triaged', 'assigned', 'in_progress', 'waiting', 'resolved', 'closed', 'cancelled',
]);

const transitions = Object.freeze({
  triage: { open: 'triaged' },
  assign: { triaged: 'assigned' },
  reassign: { assigned: 'assigned', in_progress: 'in_progress', waiting: 'waiting' },
  start: { assigned: 'in_progress' },
  wait: { in_progress: 'waiting' },
  resume: { waiting: 'in_progress' },
  resolve: { in_progress: 'resolved', waiting: 'resolved' },
  close: { resolved: 'closed' },
  cancel: { open: 'cancelled', triaged: 'cancelled', assigned: 'cancelled' },
});

export function nextSupportStatus(status, action) {
  const next = transitions[action]?.[status];
  if (!next) throw new Error(`Action ${action} is not allowed from ${status}.`);
  return next;
}

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

export function stableSupportRequestHash(value) {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

export function isSupportTerminal(status) {
  return status === 'closed' || status === 'cancelled';
}
