import { createHash } from 'node:crypto';

export const SYSTEM_STATES = Object.freeze(['commissioning', 'active', 'out_of_service', 'maintenance', 'isolated', 'decommissioned']);
export const COMPONENT_STATES = SYSTEM_STATES;
export const CYLINDER_STATES = Object.freeze(['unverified', 'available', 'issued', 'in_use', 'quarantined', 'out_of_service', 'retired']);
export const INSPECTION_OUTCOMES = Object.freeze(['passed', 'failed', 'requires_action', 'not_applicable', 'cancelled']);
export const FAULT_STATES = Object.freeze(['reported', 'acknowledged', 'work_open', 'resolved', 'closed']);

export function validateIdempotencyKey(value) {
  return typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 200;
}

export function expectedVersion(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error('expectedVersion must be a positive integer.');
  return parsed;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function hashRequest(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export function assertSystemTransition(current, next) {
  const transitions = {
    commissioning: ['active', 'out_of_service', 'maintenance', 'isolated', 'decommissioned'],
    active: ['out_of_service', 'maintenance', 'isolated', 'decommissioned'],
    out_of_service: ['active', 'maintenance', 'isolated', 'decommissioned'],
    maintenance: ['active', 'out_of_service', 'isolated', 'decommissioned'],
    isolated: ['active', 'out_of_service', 'maintenance', 'decommissioned'],
    decommissioned: [],
  };
  if (!transitions[current]?.includes(next)) throw new Error(`System cannot transition from ${current} to ${next}.`);
}

export function assertComponentTransition(current, next) {
  assertSystemTransition(current, next);
}

export function assertFaultTransition(current, next) {
  const transitions = { reported: ['acknowledged'], acknowledged: ['work_open', 'resolved'], work_open: ['resolved'], resolved: ['closed'], closed: [] };
  if (!transitions[current]?.includes(next)) throw new Error(`Fault cannot transition from ${current} to ${next}.`);
}

export function assertCylinderTransition(current, next) {
  const transitions = {
    unverified: ['quarantined', 'out_of_service'],
    available: ['issued', 'quarantined', 'out_of_service', 'retired'],
    issued: ['in_use', 'available', 'quarantined', 'out_of_service'],
    in_use: ['available', 'quarantined', 'out_of_service'],
    quarantined: ['available', 'out_of_service', 'retired'],
    out_of_service: ['quarantined', 'retired'],
    retired: [],
  };
  if (!transitions[current]?.includes(next)) throw new Error(`Cylinder cannot transition from ${current} to ${next}.`);
}
