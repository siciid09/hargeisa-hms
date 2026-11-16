const TRANSITION_PERMISSIONS: Record<string, string> = {
  accepted: 'patient_transfers.accept',
  completed: 'patient_transfers.complete',
  cancelled: 'patient_transfers.cancel',
  departed: 'patient_transfers.update',
  arrived: 'patient_transfers.update',
};

export function patientTransferTransitionPermission(status: string): string {
  return TRANSITION_PERMISSIONS[status] ?? 'patient_transfers.update';
}

export function canPerformPatientTransferTransition(
  status: string,
  permissions: ReadonlySet<string>
): boolean {
  return permissions.has(patientTransferTransitionPermission(status));
}
