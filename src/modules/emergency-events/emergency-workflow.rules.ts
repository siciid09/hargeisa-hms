export const EMERGENCY_STATES = [
  'awaiting_triage', 'triaged', 'awaiting_provider', 'in_care', 'observation',
  'disposition_pending', 'closed', 'cancelled', 'legacy_unclassified',
] as const;

export const TRIAGE_DISPOSITIONS = ['discharged', 'admitted', 'transferred', 'LWBS', 'LAMA', 'deceased'] as const;
export const ARRIVAL_MODES = ['walk_in', 'ambulance', 'private_vehicle', 'interfacility_transfer', 'referral', 'police', 'other', 'unknown'] as const;
export const CONSCIOUSNESS_LEVELS = ['alert', 'responds_to_voice', 'responds_to_pain', 'unresponsive', 'unable_to_assess'] as const;

const transitions: Readonly<Record<string, readonly string[]>> = {
  awaiting_triage: ['triaged'],
  triaged: ['awaiting_provider', 'in_care', 'observation'],
  awaiting_provider: ['in_care', 'observation'],
  in_care: ['observation'],
  observation: ['in_care'],
  disposition_pending: ['in_care', 'observation'],
  legacy_unclassified: ['awaiting_triage'],
};

export function canTransitionEmergency(from: string, to: string): boolean {
  return transitions[from]?.includes(to) ?? false;
}

export function isEmergencyState(value: string): boolean {
  return (EMERGENCY_STATES as readonly string[]).includes(value);
}

export function dispositionOwner(value: string): 'admissions' | 'transfers' | 'discharges' | null {
  if (value === 'admitted') return 'admissions';
  if (value === 'transferred') return 'transfers';
  if (value === 'discharged') return 'discharges';
  return null;
}

export function isAcuityValid(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5;
}

export function isPainScoreValid(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10);
}

export function isArrivalModeValid(value: unknown): boolean {
  return value === null || (typeof value === 'string' && (ARRIVAL_MODES as readonly string[]).includes(value));
}

export function isConsciousnessLevelValid(value: unknown): boolean {
  return value === null || (typeof value === 'string' && (CONSCIOUSNESS_LEVELS as readonly string[]).includes(value));
}
