export type LabOrderStatus = 'draft' | 'submitted' | 'in_progress' | 'completed' | 'cancelled';
export type SpecimenStatus = 'pending' | 'collected' | 'received' | 'processing' | 'processed' | 'rejected';
export type LabResultStatus = 'draft' | 'preliminary' | 'final' | 'corrected' | 'cancelled';

const orderTransitions: Record<LabOrderStatus, readonly LabOrderStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

const specimenTransitions: Record<SpecimenStatus, readonly SpecimenStatus[]> = {
  pending: ['collected', 'rejected'],
  collected: ['received', 'rejected'],
  received: ['processing', 'rejected'],
  processing: ['processed', 'rejected'],
  processed: [],
  rejected: [],
};

const resultTransitions: Record<LabResultStatus, readonly LabResultStatus[]> = {
  draft: ['preliminary', 'cancelled'],
  preliminary: ['final', 'cancelled'],
  final: ['corrected'],
  corrected: [],
  cancelled: [],
};

export function normalizeOrderStatus(status: string): LabOrderStatus {
  const normalized = status.toLowerCase() === 'ordered' ? 'submitted' : status.toLowerCase();
  if (!(normalized in orderTransitions)) throw new Error('INVALID_LAB_ORDER_STATUS');
  return normalized as LabOrderStatus;
}

export function mapLegacyOrderStatus(status: string): LabOrderStatus {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'ordered') return 'submitted';
  if (normalized === 'draft' || normalized === 'submitted' || normalized === 'in_progress' || normalized === 'completed' || normalized === 'cancelled') {
    return normalized;
  }
  throw new Error(`UNKNOWN_LEGACY_LAB_ORDER_STATUS:${status}`);
}

export function assertLabOrderTransition(current: string, next: LabOrderStatus): void {
  const from = normalizeOrderStatus(current);
  if (!orderTransitions[from].includes(next)) throw new Error('INVALID_LAB_ORDER_TRANSITION');
}

export function assertSpecimenTransition(current: string, next: SpecimenStatus, reason?: string | null): void {
  if (!(current.toLowerCase() in specimenTransitions)) throw new Error('INVALID_SPECIMEN_STATUS');
  if (!specimenTransitions[current.toLowerCase() as SpecimenStatus].includes(next)) throw new Error('INVALID_SPECIMEN_TRANSITION');
  if (next === 'rejected' && !reason?.trim()) throw new Error('SPECIMEN_REJECTION_REASON_REQUIRED');
}

export function assertLabResultTransition(current: string, next: LabResultStatus): void {
  if (!(current.toLowerCase() in resultTransitions)) throw new Error('INVALID_LAB_RESULT_STATUS');
  if (!resultTransitions[current.toLowerCase() as LabResultStatus].includes(next)) throw new Error('INVALID_LAB_RESULT_TRANSITION');
}

export function assertCorrectionReason(reason: string): void {
  if (!reason.trim()) throw new Error('CORRECTION_REASON_REQUIRED');
}

export function assertCriticalResultReadyToFinalize(
  isCritical: boolean | null,
  notification: { at?: unknown; recipient?: unknown; actor?: unknown; method?: unknown }
): void {
  if (isCritical === false) return;
  if (!notification.at || !notification.recipient || !notification.actor || typeof notification.method !== 'string' || !notification.method.trim()) {
    throw new Error('CRITICAL_NOTIFICATION_REQUIRED');
  }
}

export function assertSpecimenBelongsToOrder(specimenOrderId: string | null, resultOrderId: string): void {
  if (specimenOrderId !== null && specimenOrderId !== resultOrderId) {
    throw new Error('SPECIMEN_ORDER_MISMATCH');
  }
}

export function resolveLabOrderItemId(itemIds: readonly string[], requestedId?: string | null): string {
  if (requestedId) {
    if (!itemIds.includes(requestedId)) throw new Error('LAB_ORDER_ITEM_NOT_FOUND');
    return requestedId;
  }
  if (itemIds.length === 0) throw new Error('LAB_ORDER_ITEM_REQUIRED');
  if (itemIds.length !== 1) throw new Error('LAB_ORDER_ITEM_REQUIRED_FOR_MULTIPLE_TESTS');
  return itemIds[0];
}
