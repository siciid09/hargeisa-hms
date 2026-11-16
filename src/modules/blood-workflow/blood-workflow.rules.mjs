import { createHash } from 'node:crypto';

export const BLOOD_COMPONENT_CODES = Object.freeze([
  'red_cell_product',
  'platelet_product',
  'plasma_product',
  'cryoprecipitate',
  'whole_blood',
  'other',
]);

export const TRANSFUSION_CHECKS = Object.freeze([
  'patient_identity',
  'patient_record',
  'unit_identity',
  'component',
  'abo_rh_information',
  'expiry',
  'compatibility_reference',
  'required_documentation',
]);

const DONOR_TRANSITIONS = Object.freeze({
  eligible: new Set(['deferred', 'ineligible']),
  deferred: new Set(['eligible', 'ineligible']),
  ineligible: new Set(['eligible', 'deferred']),
});

const REQUEST_TRANSITIONS = Object.freeze({
  approve: { from: 'requested', to: 'approved' },
  reject: { from: 'requested', to: 'rejected' },
  cancel: { from: ['requested', 'approved', 'partially_issued'], to: 'cancelled' },
});

const TRANSFUSION_TRANSITIONS = Object.freeze({
  start: { from: 'ready', to: 'in_progress', timestamp: 'started_at' },
  complete: { from: 'in_progress', to: 'completed', timestamp: 'completed_at' },
  abort: { from: 'in_progress', to: 'aborted', timestamp: 'aborted_at' },
});

export function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function stableJson(value) {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashRequest(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

export function validateIdempotencyKey(value) {
  return typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 200;
}

export function text(value, name, { required = false, max = 5000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TypeError(`${name} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw new TypeError(`${name} must be text.`);
  const normalized = value.trim();
  if (!normalized && required) throw new TypeError(`${name} is required.`);
  if (normalized.length > max) throw new TypeError(`${name} is too long.`);
  return normalized || null;
}

export function uuid(value, name, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new TypeError(`${name} is required.`);
    return null;
  }
  if (!isUuid(value)) throw new TypeError(`${name} must be a UUID.`);
  return value;
}

export function expectedVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('expectedVersion must be a positive integer.');
  return value;
}

export function transitionRequest(status, action) {
  const transition = REQUEST_TRANSITIONS[action];
  if (!transition) return { ok: false, reason: 'unsupported_action' };
  const from = Array.isArray(transition.from) ? transition.from : [transition.from];
  if (!from.includes(status)) return { ok: false, reason: 'invalid_state', expected: from, actual: status };
  return { ok: true, status: transition.to };
}

export function transitionTransfusion(status, action) {
  const transition = TRANSFUSION_TRANSITIONS[action];
  if (!transition) return { ok: false, reason: 'unsupported_action' };
  if (status !== transition.from) return { ok: false, reason: 'invalid_state', expected: transition.from, actual: status };
  return { ok: true, status: transition.to, timestamp: transition.timestamp };
}

export function canReassessDonor(currentStatus, nextStatus) {
  if (currentStatus === 'pending') return ['eligible', 'deferred', 'ineligible'].includes(nextStatus);
  return Boolean(DONOR_TRANSITIONS[currentStatus]?.has(nextStatus));
}

export function evaluateIssue({
  unitStatus,
  qualificationState,
  expiresAt,
  now = new Date(),
  reservationStatus,
  requestStatus,
  crossmatchStatus,
  compatible,
  crossmatchValidUntil,
  emergency = false,
}) {
  if (!['available', 'released', 'reserved'].includes(unitStatus)) return { ok: false, reason: 'unit_unavailable' };
  if (qualificationState !== 'qualified') return { ok: false, reason: 'unit_not_qualified' };
  if (!expiresAt || new Date(expiresAt).getTime() <= new Date(now).getTime()) return { ok: false, reason: 'unit_expired_or_missing_expiry' };
  if (!['approved', 'partially_issued'].includes(requestStatus)) return { ok: false, reason: 'request_not_approved' };
  if (!emergency && reservationStatus !== 'active') return { ok: false, reason: 'active_reservation_required' };
  if (!emergency && (crossmatchStatus !== 'finalized' || compatible !== true || !crossmatchValidUntil || new Date(crossmatchValidUntil).getTime() <= new Date(now).getTime())) {
    return { ok: false, reason: 'valid_explicit_compatible_crossmatch_required' };
  }
  return { ok: true };
}

export function isTerminalTransfusion(status) {
  return status === 'completed' || status === 'aborted';
}

export function parsePage(value, fallback = 25, maximum = 100) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : fallback;
  return Number.isSafeInteger(parsed) ? Math.min(Math.max(parsed, 1), maximum) : fallback;
}
