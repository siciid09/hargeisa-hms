export const PURCHASE_ORDER_STATUSES = Object.freeze([
  'draft', 'submitted', 'approved', 'partially_received', 'received', 'rejected', 'cancelled',
]);
export const GOODS_RECEIPT_STATUSES = Object.freeze(['draft', 'posted', 'cancelled']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONEY = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const QUANTITY = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const PO_FIELDS = new Set(['supplierId', 'facilityId', 'departmentId', 'orderedAt', 'expectedAt', 'currency', 'notes', 'items']);
const PO_ITEM_FIELDS = new Set(['itemId', 'quantity', 'unitCost', 'discountAmount', 'taxAmount']);
const RECEIPT_FIELDS = new Set(['purchaseOrderId', 'locationId', 'notes', 'items']);
const RECEIPT_ITEM_FIELDS = new Set(['purchaseOrderItemId', 'quantityReceived', 'quantityRejected', 'rejectionReason', 'batchNumber', 'lotNumber', 'manufacturedDate', 'expiryDate']);
const SERVER_FIELDS = new Set([
  'id', 'organizationid', 'orgid', 'tenantid', 'status', 'ponumber', 'receiptnumber',
  'createdby', 'createdbyuserid', 'approvedby', 'approvedat', 'submittedby', 'submittedat',
  'rejectedby', 'rejectedat', 'cancelledby', 'cancelledat', 'receivedby', 'receivedbyuserid',
  'postedby', 'postedat', 'createdat', 'updatedat', 'subtotal', 'totalamount', 'linetotal',
  'quantityreceivedtotal', 'receivedquantity', 'actorid', 'authuserid', 'userid',
]);

function fail(message) { throw new TypeError(message); }

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail(label + ' must be a JSON object.');
  }
  return value;
}

function rejectExtra(value, allowed, label) {
  for (const key of Object.keys(value)) {
    const normalized = key.toLowerCase().replace(/[_-]/g, '');
    if (SERVER_FIELDS.has(normalized)) fail(label + ' contains a server-controlled field.');
    if (!allowed.has(key)) fail(label + ' contains an unsupported field.');
  }
}

export function normalizeId(value, label = 'identifier') {
  if (typeof value !== 'string' || !UUID.test(value)) fail('A valid ' + label + ' is required.');
  return value;
}

export function normalizeMoney(value, label = 'Amount', { allowZero = true } = {}) {
  if (typeof value !== 'string' || !MONEY.test(value)) fail(label + ' must be a decimal string with at most two fractional digits.');
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (!allowZero && cents === 0n) fail(label + ' must be greater than zero.');
  return { cents, value: formatMoney(cents) };
}

export function normalizeQuantity(value, label = 'Quantity', { allowZero = false } = {}) {
  if (typeof value !== 'string' || !QUANTITY.test(value)) fail(label + ' must be a decimal string with at most three fractional digits.');
  const [whole, fraction = ''] = value.split('.');
  const milli = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  if (!allowZero && milli === 0n) fail(label + ' must be greater than zero.');
  return { milli, value: formatQuantity(milli) };
}

export function formatMoney(cents) {
  const amount = BigInt(cents);
  return String(amount / 100n) + '.' + String(amount % 100n).padStart(2, '0');
}

export function formatQuantity(milli) {
  const amount = BigInt(milli);
  return String(amount / 1000n) + '.' + String(amount % 1000n).padStart(3, '0');
}

function optionalText(value, label, max = 1000) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) fail(label + ' must be plain text.');
  const text = value.trim();
  if (text.length > max) fail(label + ' must be ' + max + ' characters or fewer.');
  return text || null;
}

function requiredText(value, label, max = 500) {
  const text = optionalText(value, label, max);
  if (!text) fail(label + ' is required.');
  return text;
}

function dateOnly(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE.test(value)) fail(label + ' must use YYYY-MM-DD format.');
  const time = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) fail(label + ' is not a valid date.');
  return value;
}

function isoTimestamp(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))$/.test(value) || !Number.isFinite(Date.parse(value))) {
    fail(label + ' must be an ISO timestamp with a timezone.');
  }
  return value;
}

function parsePoItem(input, index) {
  const row = object(input, 'Purchase Order item ' + (index + 1));
  rejectExtra(row, PO_ITEM_FIELDS, 'Purchase Order item');
  const quantity = normalizeQuantity(row.quantity, 'Quantity');
  const unitCost = normalizeMoney(row.unitCost, 'Unit cost');
  const discount = normalizeMoney(row.discountAmount ?? '0', 'Discount');
  const tax = normalizeMoney(row.taxAmount ?? '0', 'Tax');
  const grossCents = (quantity.milli * unitCost.cents + 500n) / 1000n;
  if (discount.cents > grossCents) fail('Line discount cannot exceed the rounded line amount.');
  return {
    itemId: normalizeId(row.itemId, 'Inventory item identifier'),
    quantity: quantity.value,
    unitCost: unitCost.value,
    discountAmount: discount.value,
    taxAmount: tax.value,
  };
}

export function parsePurchaseOrderInput(input, { partial = false } = {}) {
  const row = object(input, 'Purchase Order');
  rejectExtra(row, PO_FIELDS, 'Purchase Order');
  const output = {};
  if (!partial || Object.hasOwn(row, 'supplierId')) output.supplierId = normalizeId(row.supplierId, 'Supplier identifier');
  if (!partial || Object.hasOwn(row, 'facilityId')) output.facilityId = normalizeId(row.facilityId, 'Facility identifier');
  if (Object.hasOwn(row, 'departmentId')) output.departmentId = row.departmentId === null || row.departmentId === '' ? null : normalizeId(row.departmentId, 'Department identifier');
  else if (!partial) output.departmentId = null;
  if (Object.hasOwn(row, 'orderedAt')) output.orderedAt = isoTimestamp(row.orderedAt, 'Order date');
  else if (!partial) output.orderedAt = null;
  if (Object.hasOwn(row, 'expectedAt')) output.expectedAt = dateOnly(row.expectedAt, 'Expected delivery date');
  else if (!partial) output.expectedAt = null;
  if (Object.hasOwn(row, 'currency')) {
    if (typeof row.currency !== 'string' || !/^[A-Za-z]{3}$/.test(row.currency.trim())) fail('Currency must be a three-letter code.');
    output.currency = row.currency.trim().toUpperCase();
  } else if (!partial) output.currency = 'USD';
  if (Object.hasOwn(row, 'notes')) output.notes = optionalText(row.notes, 'Notes', 4000);
  else if (!partial) output.notes = null;
  if (Object.hasOwn(row, 'items')) {
    if (!Array.isArray(row.items) || row.items.length < 1 || row.items.length > 100) fail('A Purchase Order must contain between 1 and 100 line items.');
    output.items = row.items.map(parsePoItem);
  } else if (!partial) {
    fail('A Purchase Order must contain at least one line item.');
  }
  if (!partial && output.expectedAt && output.orderedAt && output.expectedAt < output.orderedAt.slice(0, 10)) {
    fail('Expected delivery date must be on or after the order date.');
  }
  return output;
}

function parseReceiptItem(input, index) {
  const row = object(input, 'Goods Receipt item ' + (index + 1));
  rejectExtra(row, RECEIPT_ITEM_FIELDS, 'Goods Receipt item');
  const accepted = normalizeQuantity(row.quantityReceived, 'Accepted quantity', { allowZero: true });
  const rejected = normalizeQuantity(row.quantityRejected ?? '0', 'Rejected quantity', { allowZero: true });
  const rejectionReason = optionalText(row.rejectionReason, 'Rejection reason', 1000);
  if (accepted.milli === 0n && rejected.milli === 0n) fail('Accepted or rejected quantity must be greater than zero.');
  if (rejected.milli > 0n && !rejectionReason) fail('A rejection reason is required when rejected quantity is greater than zero.');
  const manufacturedDate = dateOnly(row.manufacturedDate, 'Manufacture date');
  const expiryDate = dateOnly(row.expiryDate, 'Expiry date');
  if (manufacturedDate && expiryDate && manufacturedDate > expiryDate) fail('Manufacture date cannot be after expiry date.');
  return {
    purchaseOrderItemId: normalizeId(row.purchaseOrderItemId, 'Purchase Order item identifier'),
    quantityReceived: accepted.value,
    quantityRejected: rejected.value,
    rejectionReason,
    batchNumber: optionalText(row.batchNumber, 'Batch number', 120),
    lotNumber: optionalText(row.lotNumber, 'Lot number', 120),
    manufacturedDate,
    expiryDate,
  };
}

export function parseGoodsReceiptInput(input, { partial = false } = {}) {
  const row = object(input, 'Goods Receipt');
  rejectExtra(row, RECEIPT_FIELDS, 'Goods Receipt');
  const output = {};
  if (!partial || Object.hasOwn(row, 'purchaseOrderId')) output.purchaseOrderId = normalizeId(row.purchaseOrderId, 'Purchase Order identifier');
  if (!partial || Object.hasOwn(row, 'locationId')) output.locationId = normalizeId(row.locationId, 'Inventory location identifier');
  if (Object.hasOwn(row, 'notes')) output.notes = optionalText(row.notes, 'Notes', 4000);
  else if (!partial) output.notes = null;
  if (Object.hasOwn(row, 'items')) {
    if (!Array.isArray(row.items) || row.items.length < 1 || row.items.length > 100) fail('A Goods Receipt must contain between 1 and 100 line items.');
    output.items = row.items.map(parseReceiptItem);
  } else if (!partial) {
    fail('A Goods Receipt must contain at least one line item.');
  }
  return output;
}

export function parseActionReason(input, label = 'Reason') {
  const row = object(input, 'Action');
  rejectExtra(row, new Set(['reason']), 'Action');
  return requiredText(row.reason, label, 1000);
}

export function parseListFilters(params, kind = 'purchase-order') {
  const allowed = kind === 'goods-receipt'
    ? new Set(['draft', 'posted', 'cancelled'])
    : new Set(PURCHASE_ORDER_STATUSES);
  const status = params.get('status') || null;
  if (status && !allowed.has(status)) fail('Unsupported workflow status filter.');
  const limit = Number(params.get('limit') ?? '25');
  const offset = Number(params.get('offset') ?? '0');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('Page size must be between 1 and 100.');
  if (!Number.isInteger(offset) || offset < 0 || offset > 1000000) fail('Page offset is invalid.');
  const search = optionalText(params.get('search'), 'Search', 120);
  const supplierId = params.get('supplierId') ? normalizeId(params.get('supplierId'), 'Supplier identifier') : null;
  const from = dateOnly(params.get('from'), 'Start date');
  const to = dateOnly(params.get('to'), 'End date');
  if (from && to && from > to) fail('Start date must be on or before end date.');
  return { status, limit, offset, search, supplierId, from, to };
}

export function canTransitionPurchaseOrder(status, action) {
  const transitions = {
    submit: ['draft'], approve: ['submitted'], reject: ['submitted'],
    cancel: ['draft', 'submitted', 'approved'],
  };
  return Boolean(transitions[action]?.includes(status));
}

export function canTransitionGoodsReceipt(status, action) {
  return status === 'draft' && (action === 'post' || action === 'cancel');
}
