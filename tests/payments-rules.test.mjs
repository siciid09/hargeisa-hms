import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseMoney, paymentReceiptNumber, refundWithinAllocatedAmount } from '../src/modules/billing/billing-money.mjs';

test('receipt number is stable and derived from the organization-scoped payment number', () => {
  assert.equal(paymentReceiptNumber('PAY-2026-00000042'), 'RCT-PAY-2026-00000042');
  assert.throws(() => paymentReceiptNumber('42'), /payment number/);
});

test('partial refunds cannot exceed the allocated amount after earlier reservations', () => {
  const allocated = parseMoney('100.00');
  const firstRequest = parseMoney('30.00');
  const secondRequest = parseMoney('70.00');
  const overLimit = parseMoney('70.01');
  assert.equal(refundWithinAllocatedAmount(allocated, 0n, firstRequest), true);
  assert.equal(refundWithinAllocatedAmount(allocated, firstRequest, secondRequest), true);
  assert.equal(refundWithinAllocatedAmount(allocated, firstRequest, overLimit), false);
  assert.equal(formatMoney(allocated - firstRequest - secondRequest), '0.00');
});

test('refund requests must be positive and stored money is evaluated in cents', () => {
  assert.equal(refundWithinAllocatedAmount(parseMoney('0.10'), 0n, parseMoney('0.10')), true);
  assert.equal(refundWithinAllocatedAmount(parseMoney('0.10'), 0n, 0n), false);
  assert.equal(refundWithinAllocatedAmount(parseMoney('0.10'), parseMoney('0.01'), parseMoney('0.10')), false);
});