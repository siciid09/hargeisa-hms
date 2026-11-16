import type { NextRequest } from 'next/server';
import { requireAllPermissions, requireAnyPermission, requirePermission } from '@/lib/authorization';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import * as procurement from './procurement.service';

type ItemContext = { params: Promise<{ purchaseOrderId?: string; goodsReceiptId?: string; action?: string }> };

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Request body must be a JSON object.');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}

function requireEmpty(input: Record<string, unknown>) {
  if (Object.keys(input).length) throw new ValidationError('This Procurement action does not accept request fields.');
}

export async function handlePurchaseOrders(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.PURCHASE_ORDERS.READ);
      return successResponse(await procurement.listPurchaseOrders(auth, req.nextUrl.searchParams));
    }
    if (req.method === 'POST') {
      const auth = await requirePermission(req, PERMISSIONS.PURCHASE_ORDERS.CREATE);
      return successResponse(await procurement.createPurchaseOrder(auth, await readBody(req)), 201);
    }
    throw new ValidationError('Unsupported Purchase Orders method.');
  } catch (error) { return errorResponse(error); }
}

export async function handlePurchaseOrder(req: NextRequest, context: ItemContext) {
  try {
    const { purchaseOrderId } = await context.params;
    if (!purchaseOrderId) throw new ValidationError('Purchase Order identifier is required.');
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.PURCHASE_ORDERS.READ);
      return successResponse(await procurement.getPurchaseOrder(auth, purchaseOrderId));
    }
    if (req.method === 'PATCH') {
      const auth = await requirePermission(req, PERMISSIONS.PURCHASE_ORDERS.UPDATE);
      return successResponse(await procurement.updatePurchaseOrder(auth, purchaseOrderId, await readBody(req)));
    }
    throw new ValidationError('Unsupported Purchase Order method.');
  } catch (error) { return errorResponse(error); }
}

const purchaseOrderActionPermissions = {
  submit: PERMISSIONS.PURCHASE_ORDERS.SUBMIT,
  approve: PERMISSIONS.PURCHASE_ORDERS.APPROVE,
  reject: PERMISSIONS.PURCHASE_ORDERS.REJECT,
  cancel: PERMISSIONS.PURCHASE_ORDERS.CANCEL,
} as const;

export async function handlePurchaseOrderAction(req: NextRequest, context: ItemContext) {
  try {
    if (req.method !== 'POST') throw new ValidationError('Purchase Order workflow actions require POST.');
    const { purchaseOrderId, action } = await context.params;
    if (!purchaseOrderId || !action || !Object.hasOwn(purchaseOrderActionPermissions, action)) throw new ValidationError('Unsupported Purchase Order action.');
    const typedAction = action as keyof typeof purchaseOrderActionPermissions;
    const auth = await requirePermission(req, purchaseOrderActionPermissions[typedAction]);
    const body = await readBody(req);
    if (typedAction === 'submit' || typedAction === 'approve') requireEmpty(body);
    return successResponse(await procurement.performPurchaseOrderAction(auth, purchaseOrderId, typedAction, body));
  } catch (error) { return errorResponse(error); }
}

export async function handleGoodsReceipts(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.GOODS_RECEIPTS.READ);
      return successResponse(await procurement.listGoodsReceipts(auth, req.nextUrl.searchParams));
    }
    if (req.method === 'POST') {
      const auth = await requirePermission(req, PERMISSIONS.GOODS_RECEIPTS.CREATE);
      return successResponse(await procurement.createGoodsReceipt(auth, await readBody(req)), 201);
    }
    throw new ValidationError('Unsupported Goods Receipts method.');
  } catch (error) { return errorResponse(error); }
}

export async function handleGoodsReceipt(req: NextRequest, context: ItemContext) {
  try {
    const { goodsReceiptId } = await context.params;
    if (!goodsReceiptId) throw new ValidationError('Goods Receipt identifier is required.');
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.GOODS_RECEIPTS.READ);
      return successResponse(await procurement.getGoodsReceipt(auth, goodsReceiptId));
    }
    if (req.method === 'PATCH') {
      const auth = await requirePermission(req, PERMISSIONS.GOODS_RECEIPTS.UPDATE);
      return successResponse(await procurement.updateGoodsReceipt(auth, goodsReceiptId, await readBody(req)));
    }
    throw new ValidationError('Unsupported Goods Receipt method.');
  } catch (error) { return errorResponse(error); }
}

const goodsReceiptActionPermissions = {
  post: PERMISSIONS.GOODS_RECEIPTS.POST,
  cancel: PERMISSIONS.GOODS_RECEIPTS.CANCEL,
} as const;

export async function handleGoodsReceiptAction(req: NextRequest, context: ItemContext) {
  try {
    if (req.method !== 'POST') throw new ValidationError('Goods Receipt workflow actions require POST.');
    const { goodsReceiptId, action } = await context.params;
    if (!goodsReceiptId || !action || !Object.hasOwn(goodsReceiptActionPermissions, action)) throw new ValidationError('Unsupported Goods Receipt action.');
    const typedAction = action as keyof typeof goodsReceiptActionPermissions;
    const auth = await requirePermission(req, goodsReceiptActionPermissions[typedAction]);
    const body = await readBody(req);
    if (typedAction === 'post') requireEmpty(body);
    if (typedAction === 'post') return successResponse(await procurement.postGoodsReceipt(auth, goodsReceiptId));
    return successResponse(await procurement.cancelGoodsReceipt(auth, goodsReceiptId, body));
  } catch (error) { return errorResponse(error); }
}

export async function handleProcurementSummary(req: NextRequest) {
  try {
    const auth = await requireAllPermissions(req, [PERMISSIONS.PURCHASE_ORDERS.READ, PERMISSIONS.GOODS_RECEIPTS.READ]);
    return successResponse(await procurement.getProcurementSummary(auth));
  } catch (error) { return errorResponse(error); }
}

export async function handleProcurementLookups(req: NextRequest) {
  try {
    const auth = await requireAnyPermission(req, [PERMISSIONS.PURCHASE_ORDERS.READ, PERMISSIONS.PURCHASE_ORDERS.CREATE,
      PERMISSIONS.GOODS_RECEIPTS.READ, PERMISSIONS.GOODS_RECEIPTS.CREATE]);
    return successResponse(await procurement.getProcurementLookups(auth));
  } catch (error) { return errorResponse(error); }
}
