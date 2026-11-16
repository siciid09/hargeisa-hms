import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateInvoiceBalance,
  assertInvoiceTransition,
  calculatePercentDiscount,
  formatMoney,
  multiplyMoneyByQuantity,
  nextPaymentState,
  parseMoney,
  parseQuantity,
} from '../src/modules/billing/billing-money.mjs';

test('money requires decimal strings and enforces precision/range', () => {
  assert.equal(parseMoney('124.5'), 12450n);
  assert.equal(parseMoney('0.00'), 0n);
  assert.throws(() => parseMoney(12.5), /decimal string/);
  assert.throws(() => parseMoney('1.005'), /decimal string/);
  assert.throws(() => parseMoney('01.00'), /decimal string/);
  assert.throws(() => parseMoney('0.00', { positive: true }), /greater than zero/);
});

test('money multiplication uses integer cents and rounds half up', () => {
  assert.equal(formatMoney(multiplyMoneyByQuantity(parseMoney('12.10'), parseQuantity('1.125'))), '13.61');
  assert.equal(formatMoney(multiplyMoneyByQuantity(parseMoney('0.01'), parseQuantity('0.500'))), '0.01');
  assert.equal(formatMoney(multiplyMoneyByQuantity(parseMoney('19.99'), parseQuantity('3'))), '59.97');
});

test('percentage discounts round to cents and reject values outside range', () => {
  assert.equal(formatMoney(calculatePercentDiscount(parseMoney('199.99'), 1250n)), '25.00');
  assert.equal(formatMoney(calculatePercentDiscount(parseMoney('0.01'), 5000n)), '0.01');
  assert.throws(() => calculatePercentDiscount(1000n, 0n), /at most 100 percent/);
  assert.throws(() => calculatePercentDiscount(1000n, 10001n), /at most 100 percent/);
});

test('invoice allocation prevents over-allocation and derives paid balance exactly', () => {
  assert.deepEqual(allocateInvoiceBalance({ paidCents: 0n, balanceCents: 10005n, paymentCents: 10005n, allocationCents: 5005n }), { paidCents: 5005n, balanceCents: 5000n });
  assert.deepEqual(allocateInvoiceBalance({ paidCents: 5000n, balanceCents: 5000n, paymentCents: 5000n, allocationCents: 5000n }), { paidCents: 10000n, balanceCents: 0n });
  assert.throws(() => allocateInvoiceBalance({ paidCents: 0n, balanceCents: 100n, paymentCents: 100n, allocationCents: 101n }), /payment amount/);
  assert.throws(() => allocateInvoiceBalance({ paidCents: 0n, balanceCents: 100n, paymentCents: 200n, allocationCents: 101n }), /invoice balance/);
  assert.equal(nextPaymentState(10000n, 0n), 'issued');
  assert.equal(nextPaymentState(10000n, 2500n), 'partially_paid');
  assert.equal(nextPaymentState(10000n, 10000n), 'paid');
});

test('invoice workflow rejects invalid and destructive state changes', () => {
  assert.equal(assertInvoiceTransition('draft', 'issue'), true);
  assert.equal(assertInvoiceTransition('issued', 'void'), true);
  assert.throws(() => assertInvoiceTransition('paid', 'void'), /Cannot void/);
  assert.throws(() => assertInvoiceTransition('draft', 'correct'), /Cannot correct/);
});
