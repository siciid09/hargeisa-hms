export const INVENTORY_ITEM_TYPES = [
  'MEDICATION',
  'MEDICAL_SUPPLY',
  'CONSUMABLE',
  'OTHER',
] as const;

export const INVENTORY_LOCATION_TYPES = [
  'STORE',
  'PHARMACY',
  'WARD',
  'DEPARTMENT',
  'OTHER',
] as const;

export const STOCK_TRANSACTION_TYPES = [
  'RECEIVE',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'TRANSFER',
  'REQUISITION_ISSUE',
  'DISPENSE',
] as const;

export const STOCK_REQUISITION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'REJECTED',
  'CANCELLED',
] as const;

export const STOCK_REQUISITION_PRIORITIES = [
  'LOW',
  'NORMAL',
  'HIGH',
] as const;

export type StockRequisitionStatus = (typeof STOCK_REQUISITION_STATUSES)[number];

const allowedTransitions: Record<StockRequisitionStatus, readonly StockRequisitionStatus[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PARTIALLY_FULFILLED', 'FULFILLED', 'CANCELLED'],
  PARTIALLY_FULFILLED: ['PARTIALLY_FULFILLED', 'FULFILLED'],
  FULFILLED: [],
  REJECTED: [],
  CANCELLED: [],
};

export function canTransitionRequisition(
  current: StockRequisitionStatus,
  next: StockRequisitionStatus,
  issuedQuantity = 0,
) {
  if (current === 'APPROVED' && next === 'CANCELLED' && issuedQuantity > 0) return false;
  if (current === 'PARTIALLY_FULFILLED' && next === 'CANCELLED') return false;
  return allowedTransitions[current].includes(next);
}

export function availableQuantity(onHand: number, reserved: number) {
  return onHand - reserved;
}

export interface FefoBatchCandidate {
  id: string;
  expiryDate: string | null;
  available: number;
}

export function preferredFefoBatch(
  candidates: FefoBatchCandidate[],
  asOfDate: string,
) {
  return candidates
    .filter((batch) => batch.expiryDate !== null && batch.expiryDate >= asOfDate && batch.available > 0)
    .sort((left, right) => {
      const expiryOrder = (left.expiryDate ?? '').localeCompare(right.expiryDate ?? '');
      return expiryOrder || left.id.localeCompare(right.id);
    })[0] ?? null;
}
