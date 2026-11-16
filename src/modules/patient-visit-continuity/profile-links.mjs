export function patientVisitProfileHref(target, patientId, recordId) {
  if (typeof recordId !== 'string' || !recordId.trim()) return null;

  if (target === 'appointment') {
    return `/appointments?${new URLSearchParams({ appointmentId: recordId })}`;
  }
  if (target === 'encounter' && typeof patientId === 'string' && patientId.trim()) {
    return `/clinical/${encodeURIComponent(patientId)}?${new URLSearchParams({ encounterId: recordId })}`;
  }
  if (target === 'lab-result') {
    return `/laboratory?${new URLSearchParams({ resultId: recordId })}`;
  }
  return null;
}

export function patientVisitLabResultStatus(item) {
  if (!item || typeof item !== 'object') return '';
  const resultStatus = item.resultStatus ?? item.result_status;
  return typeof resultStatus === 'string' ? resultStatus : '';
}


export function patientVisitPanelState({ loading = false, error = '', empty = false } = {}) {
  if (loading) return 'loading';
  if (typeof error === 'string' ? error.length > 0 : Boolean(error)) return 'error';
  return empty ? 'empty' : 'ready';
}
