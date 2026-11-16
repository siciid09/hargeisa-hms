import { createHash } from 'node:crypto';

export const TRIP_ACTIONS = Object.freeze({
  start: Object.freeze({ from: 'planned', to: 'en_route', timestamp: 'started_at' }),
  arrive_pickup: Object.freeze({ from: 'en_route', to: 'at_pickup', timestamp: 'pickup_arrival_at' }),
  load_patient: Object.freeze({ from: 'at_pickup', to: 'patient_loaded', timestamp: 'patient_loaded_at' }),
  depart_pickup: Object.freeze({ from: 'patient_loaded', to: 'in_transit', timestamp: 'departed_pickup_at' }),
  arrive_destination: Object.freeze({ from: 'in_transit', to: 'arrived', timestamp: 'arrived_destination_at' }),
  complete: Object.freeze({ from: 'arrived', to: 'completed', timestamp: 'completed_at' }),
});

export const VEHICLE_STATUS_TRANSITIONS = Object.freeze({
  available: Object.freeze(['maintenance', 'out_of_service']),
  maintenance: Object.freeze(['available', 'out_of_service']),
  out_of_service: Object.freeze(['maintenance']),
  dispatched: Object.freeze([]),
});

export function isVehicleStatus(status) {
  return Object.hasOwn(VEHICLE_STATUS_TRANSITIONS, status);
}

export function canTransitionVehicleStatus(current, next) {
  return isVehicleStatus(current) && VEHICLE_STATUS_TRANSITIONS[current].includes(next);
}

export function isExpectedVersion(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashRequest(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

export function transitionTrip(status, action) {
  const transition = TRIP_ACTIONS[action];
  if (!transition) return { ok: false, reason: 'unsupported_action' };
  if (status !== transition.from) return { ok: false, reason: 'invalid_state', expected: transition.from, actual: status };
  return { ok: true, status: transition.to, timestamp: transition.timestamp };
}

export function validateIdempotencyKey(value) {
  return typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 200;
}

export function parsePage(value, fallback, maximum) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : fallback;
  return Number.isSafeInteger(parsed) ? Math.min(Math.max(parsed, 0), maximum) : fallback;
}

export function normalizeNonEmptyText(value, maximum) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maximum ? normalized : null;
}
