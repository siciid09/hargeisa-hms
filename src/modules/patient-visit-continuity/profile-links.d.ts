export type PatientVisitProfileTarget = 'appointment' | 'encounter' | 'lab-result';

export function patientVisitProfileHref(
  target: PatientVisitProfileTarget,
  patientId: string,
  recordId: string,
): string | null;

export function patientVisitLabResultStatus(item: Record<string, unknown> | null | undefined): string;

export function patientVisitPanelState(options?: { loading?: boolean; error?: string | boolean; empty?: boolean }): 'loading' | 'error' | 'empty' | 'ready';
