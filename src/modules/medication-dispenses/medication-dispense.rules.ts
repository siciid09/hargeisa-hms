export interface MedicationRequestDispenseEligibility {
  status?: unknown;
  intent?: unknown;
}

export function isMedicationRequestEligibleForDispense(
  request: MedicationRequestDispenseEligibility,
): boolean {
  return request.status === 'active' && request.intent === 'order';
}
