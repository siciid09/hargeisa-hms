export const TASK_TYPES = Object.freeze([
  'routine_cleaning',
  'room_turnover',
  'discharge_cleaning',
  'scheduled_area_cleaning',
  'urgent_cleaning_request',
  'special_request',
]);

export const TASK_PRIORITIES = Object.freeze(['standard', 'urgent']);

export const TASK_STATUSES = Object.freeze([
  'requested',
  'scheduled',
  'assigned',
  'in_progress',
  'completed',
  'verified',
  'returned_for_rework',
  'cancelled',
]);

const TRANSITIONS = Object.freeze({
  requested: Object.freeze({ schedule: 'scheduled', assign: 'assigned', cancel: 'cancelled' }),
  scheduled: Object.freeze({ assign: 'assigned', cancel: 'cancelled' }),
  assigned: Object.freeze({ start: 'in_progress', cancel: 'cancelled' }),
  in_progress: Object.freeze({ complete: 'completed' }),
  completed: Object.freeze({ verify: 'verified', rework: 'returned_for_rework' }),
  verified: Object.freeze({}),
  returned_for_rework: Object.freeze({ assign: 'assigned', start: 'in_progress' }),
  cancelled: Object.freeze({}),
});

export function nextTaskStatus(currentStatus, action) {
  const next = TRANSITIONS[currentStatus]?.[action];
  if (!next) throw new Error('INVALID_HOUSEKEEPING_TRANSITION');
  return next;
}

export function isTerminalTaskStatus(status) {
  return status === 'verified' || status === 'cancelled';
}

export function stableRequestHash(value) {
  const normalize = (item) => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, normalize(item[key])]));
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}
