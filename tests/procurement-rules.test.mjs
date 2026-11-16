import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canTransitionGoodsReceipt, canTransitionPurchaseOrder, formatMoney, formatQuantity,
  normalizeMoney, normalizeQuantity, parseActionReason, parseGoodsReceiptInput,
  parseListFilters, parsePurchaseOrderInput,
} from '../src/modules/procurement/procurement-rules.mjs';

const supplierId = 'b5aa5e9b-9549-4ba7-8de3-8c5ae36bc631';
const facilityId = '54d287e2-94a5-4cf6-8ea5-d965ae226e46';
const itemId = '5a221594-1b66-466d-b0c0-ae3a8c6aa64b';
const poItemId = 'b7662cd9-0063-4c33-85bb-a10db230a112';
const locationId = 'fd36bfe4-e461-4436-a120-fcb4d26bb86a';

test('money parsing and formatting stay decimal-safe for large values', () => {
  const parsed = normalizeMoney('900719925474.09', 'Amount');
  assert.equal(parsed.cents, BigInt('90071992547409'));
  assert.equal(formatMoney(parsed.cents), '900719925474.09');
  assert.equal(formatMoney(normalizeMoney('12.5').cents), '12.50');
  assert.throws(() => normalizeMoney(12.5), /decimal string/);
  assert.throws(() => normalizeMoney('1.001'), /at most two/);
});

test('quantities are canonicalized to three decimals and reject zero by default', () => {
  assert.equal(normalizeQuantity('1.2').value, '1.200');
  assert.equal(formatQuantity(BigInt('1234')), '1.234');
  assert.throws(() => normalizeQuantity('0'), /greater than zero/);
  assert.throws(() => normalizeQuantity('1.0001'), /at most three/);
});

test('Purchase Order input accepts only draft fields and requires at least one item', () => {
  const parsed = parsePurchaseOrderInput({
    supplierId, facilityId, currency: 'usd', expectedAt: '2026-10-01',
    items: [{ itemId, quantity: '2.125', unitCost: '4.20', discountAmount: '0.20', taxAmount: '0.10' }],
  });
  assert.equal(parsed.currency, 'USD');
  assert.equal(parsed.items?.[0]?.quantity, '2.125');
  assert.throws(() => parsePurchaseOrderInput({ supplierId, facilityId, items: [] }), /between 1 and 100/);
  assert.throws(() => parsePurchaseOrderInput({ supplierId, facilityId, createdBy: itemId, items: [{ itemId, quantity: '1', unitCost: '1' }] }), /server-controlled/);
  assert.throws(() => parsePurchaseOrderInput({ supplierId, facilityId, items: [{ itemId, quantity: 0.5, unitCost: '1' }] }), /decimal string/);
});

test('Purchase Order lines cannot discount below zero line value', () => {
  assert.throws(() => parsePurchaseOrderInput({ supplierId, facilityId, items: [{ itemId, quantity: '1.000', unitCost: '2.00', discountAmount: '2.01' }] }), /discount cannot exceed/);
});

test('Goods Receipt supports rejected quantity only when a reason is present', () => {
  const parsed = parseGoodsReceiptInput({
    purchaseOrderId: poItemId, locationId,
    items: [{ purchaseOrderItemId: poItemId, quantityReceived: '0', quantityRejected: '1.25', rejectionReason: 'Damaged packaging' }],
  });
  assert.equal(parsed.items?.[0]?.quantityReceived, '0.000');
  assert.equal(parsed.items?.[0]?.quantityRejected, '1.250');
  assert.throws(() => parseGoodsReceiptInput({ purchaseOrderId: poItemId, locationId, items: [{ purchaseOrderItemId: poItemId, quantityReceived: '0', quantityRejected: '1' }] }), /reason is required/);
  assert.throws(() => parseGoodsReceiptInput({ purchaseOrderId: poItemId, locationId, items: [{ purchaseOrderItemId: poItemId, quantityReceived: '0', quantityRejected: '0' }] }), /Accepted or rejected quantity/);
});

test('Goods Receipt rejects forged item ownership and unsupported fields', () => {
  assert.throws(() => parseGoodsReceiptInput({ purchaseOrderId: poItemId, locationId, organizationId: supplierId, items: [] }), /server-controlled/);
  assert.throws(() => parseGoodsReceiptInput({ purchaseOrderId: poItemId, locationId, items: [{ purchaseOrderItemId: poItemId, quantityReceived: '1', actorId: supplierId }] }), /server-controlled/);
});

test('action reasons are required and cannot carry actor or organization fields', () => {
  assert.equal(parseActionReason({ reason: 'Supplier delivered damaged goods' }), 'Supplier delivered damaged goods');
  assert.throws(() => parseActionReason({ reason: '  ' }), /required/);
  assert.throws(() => parseActionReason({ reason: 'Duplicate', userId: supplierId }), /server-controlled/);
});

test('workflow transitions are narrow and terminal statuses remain terminal', () => {
  assert.equal(canTransitionPurchaseOrder('draft', 'submit'), true);
  assert.equal(canTransitionPurchaseOrder('submitted', 'approve'), true);
  assert.equal(canTransitionPurchaseOrder('submitted', 'reject'), true);
  assert.equal(canTransitionPurchaseOrder('approved', 'cancel'), true);
  assert.equal(canTransitionPurchaseOrder('received', 'cancel'), false);
  assert.equal(canTransitionPurchaseOrder('rejected', 'approve'), false);
  assert.equal(canTransitionGoodsReceipt('draft', 'post'), true);
  assert.equal(canTransitionGoodsReceipt('draft', 'cancel'), true);
  assert.equal(canTransitionGoodsReceipt('posted', 'cancel'), false);
});

test('list filters enforce bounded paging, dates, and the appropriate status vocabulary', () => {
  const filters = parseListFilters(new URLSearchParams('limit=50&offset=25&search=gloves&from=2026-09-01&to=2026-09-30'));
  assert.equal(filters.limit, 50);
  assert.equal(filters.offset, 25);
  assert.equal(filters.search, 'gloves');
  assert.throws(() => parseListFilters(new URLSearchParams('limit=101')), /between 1 and 100/);
  assert.throws(() => parseListFilters(new URLSearchParams('status=posted')), /Unsupported/);
  assert.throws(() => parseListFilters(new URLSearchParams('status=approved'), 'goods-receipt'), /Unsupported/);
  assert.throws(() => parseListFilters(new URLSearchParams('from=2026-10-01&to=2026-09-01')), /on or before/);
});
