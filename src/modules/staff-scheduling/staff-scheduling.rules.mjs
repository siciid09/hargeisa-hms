export const SHIFT_STATES = Object.freeze(['scheduled', 'in_progress', 'completed', 'cancelled', 'missed']);
export const LEAVE_STATES = Object.freeze(['requested', 'under_review', 'approved', 'rejected', 'cancelled']);

const SHIFT_ACTIONS = Object.freeze({
  clock_in: { from: ['scheduled'], to: 'in_progress' },
  clock_out: { from: ['in_progress'], to: 'completed' },
  cancel: { from: ['scheduled'], to: 'cancelled' },
  mark_missed: { from: ['scheduled'], to: 'missed' },
  reschedule: { from: ['scheduled'], to: 'scheduled' },
  reassign: { from: ['scheduled'], to: 'scheduled' },
});

const LEAVE_ACTIONS = Object.freeze({
  review: { from: ['requested'], to: 'under_review' },
  approve: { from: ['requested', 'under_review'], to: 'approved' },
  reject: { from: ['requested', 'under_review'], to: 'rejected' },
  cancel: { from: ['requested'], to: 'cancelled' },
});

const CORRECTION_ACTIONS = Object.freeze({
  approve: { from: ['requested'], to: 'approved' },
  reject: { from: ['requested'], to: 'rejected' },
  cancel: { from: ['requested'], to: 'cancelled' },
});

export function resolveShiftTransition(state, action) {
  const transition = SHIFT_ACTIONS[action];
  if (!transition || !transition.from.includes(state)) return null;
  return { from: state, to: transition.to, action };
}

export function resolveLeaveTransition(state, action) {
  const transition = LEAVE_ACTIONS[action];
  if (!transition || !transition.from.includes(state)) return null;
  return { from: state, to: transition.to, action };
}

export function resolveCorrectionTransition(state, action) {
  const transition = CORRECTION_ACTIONS[action];
  if (!transition || !transition.from.includes(state)) return null;
  return { from: state, to: transition.to, action };
}

export function validateLocalShiftWindow({ shiftDate, startTime, endDate, endTime, timezone }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(shiftDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return false;
  const parsedStartDate = new Date(`${shiftDate}T00:00:00Z`);
  const parsedEndDate = new Date(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(parsedStartDate.getTime()) || !Number.isFinite(parsedEndDate.getTime()) || parsedStartDate.toISOString().slice(0, 10) !== shiftDate || parsedEndDate.toISOString().slice(0, 10) !== endDate) return false;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(startTime) || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(endTime)) return false;
  const start = Date.parse(`${shiftDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return false;
  if (end === start && endTime <= startTime) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format(new Date(0));
  } catch {
    return false;
  }
  return true;
}

export function intervalsOverlap(leftStart, leftEnd, rightStart, rightEnd) {
  const values = [leftStart, leftEnd, rightStart, rightEnd].map((value) => new Date(value).getTime());
  if (values.some((value) => !Number.isFinite(value)) || values[1] <= values[0] || values[3] <= values[2]) return false;
  return values[0] < values[3] && values[2] < values[1];
}

export function compareOperationalTiming(actualAt, scheduledAt) {
  const actual = new Date(actualAt).getTime();
  const scheduled = new Date(scheduledAt).getTime();
  if (!Number.isFinite(actual) || !Number.isFinite(scheduled)) return null;
  return actual - scheduled;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
