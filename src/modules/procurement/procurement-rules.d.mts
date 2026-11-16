export type ProcurementPurchaseOrderInput = {
  supplierId: string;
  facilityId: string;
  departmentId?: string | null;
  orderedAt?: string | null;
  expectedAt?: string | null;
  currency?: string;
  notes?: string | null;
  items: Array<{ itemId: string; quantity: string; unitCost: string; discountAmount: string; taxAmount: string }>;
};

export type ProcurementGoodsReceiptInput = {
  purchaseOrderId: string;
  locationId: string;
  notes?: string | null;
  items: Array<{
    purchaseOrderItemId: string;
    quantityReceived: string;
    quantityRejected: string;
    rejectionReason: string | null;
    batchNumber: string | null;
    lotNumber: string | null;
    manufacturedDate: string | null;
    expiryDate: string | null;
  }>;
};

export function normalizeId(value: unknown, label?: string): string;
export function normalizeMoney(value: unknown, label?: string, options?: { allowZero?: boolean }): { cents: bigint; value: string };
export function normalizeQuantity(value: unknown, label?: string, options?: { allowZero?: boolean }): { milli: bigint; value: string };
export function formatMoney(cents: bigint): string;
export function formatQuantity(milli: bigint): string;
export function parsePurchaseOrderInput(input: unknown, options?: { partial?: boolean }): Partial<ProcurementPurchaseOrderInput>;
export function parseGoodsReceiptInput(input: unknown, options?: { partial?: boolean }): Partial<ProcurementGoodsReceiptInput>;
export function parseActionReason(input: unknown, label?: string): string;
export function parseListFilters(params: URLSearchParams, kind?: 'purchase-order' | 'goods-receipt'): Record<string, unknown>;
export function canTransitionPurchaseOrder(status: string, action: string): boolean;
export function canTransitionGoodsReceipt(status: string, action: string): boolean;
export const PURCHASE_ORDER_STATUSES: readonly string[];
export const GOODS_RECEIPT_STATUSES: readonly string[];
