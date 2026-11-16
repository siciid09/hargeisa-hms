const MONEY_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const QUANTITY_PATTERN = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/;

export function parseMoney(value, { positive = false, allowZero = true } = {}) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    throw new TypeError('Money must be a decimal string with at most two fractional digits.');
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (positive && cents <= 0n) throw new RangeError('Amount must be greater than zero.');
  if (!allowZero && cents === 0n) throw new RangeError('Amount must be greater than zero.');
  return cents;
}

export function parseQuantity(value) {
  if (typeof value !== 'string' || !QUANTITY_PATTERN.test(value)) {
    throw new TypeError('Quantity must be a decimal string with at most three fractional digits.');
  }
  const [whole, fraction = ''] = value.split('.');
  const micros = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  if (micros <= 0n) throw new RangeError('Quantity must be greater than zero.');
  return micros;
}

export function formatMoney(cents) {
  const value = BigInt(cents);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const result = `${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
  return negative ? `-${result}` : result;
}

export function multiplyMoneyByQuantity(unitPrice, quantity) {
  const cents = BigInt(unitPrice);
  const milliUnits = BigInt(quantity);
  const product = cents * milliUnits;
  const rounded = (product + 500n) / 1000n;
  return rounded;
}

export function calculatePercentDiscount(subtotalCents, percentCents) {
  const subtotal = BigInt(subtotalCents);
  const percent = BigInt(percentCents);
  if (percent <= 0n || percent > 10000n) throw new RangeError('Percentage must be above zero and at most 100 percent.');
  return (subtotal * percent + 5000n) / 10000n;
}

export function allocateInvoiceBalance({ paidCents, balanceCents, paymentCents, allocationCents }) {
  const paid = BigInt(paidCents);
  const balance = BigInt(balanceCents);
  const payment = BigInt(paymentCents);
  const allocation = BigInt(allocationCents);
  if (allocation <= 0n) throw new RangeError('Allocation must be greater than zero.');
  if (allocation > payment) throw new RangeError('Allocation exceeds the unallocated payment amount.');
  if (allocation > balance) throw new RangeError('Allocation exceeds the invoice balance.');
  return { paidCents: paid + allocation, balanceCents: balance - allocation };
}

export function assertInvoiceTransition(status, action) {
  const allowed = {
    issue: ['draft'],
    cancel: ['draft'],
    void: ['issued'],
    correct: ['issued'],
  };
  if (!allowed[action]?.includes(status)) throw new RangeError(`Cannot ${action} an invoice in ${status} state.`);
  return true;
}

export function nextPaymentState(totalCents, paidCents) {
  const total = BigInt(totalCents);
  const paid = BigInt(paidCents);
  if (paid > total) throw new RangeError('Paid amount cannot exceed invoice total.');
  if (paid === 0n) return 'issued';
  if (paid === total) return 'paid';
  return 'partially_paid';
}

export function paymentReceiptNumber(paymentNumber) {
  if (typeof paymentNumber !== 'string' || !/^PAY-\d{4}-\d{8}$/.test(paymentNumber)) {
    throw new TypeError('A valid payment number is required to derive a receipt number.');
  }
  return 'RCT-' + paymentNumber;
}

export function refundWithinAllocatedAmount(allocatedCents, reservedRefundCents, requestedCents) {
  const allocated = BigInt(allocatedCents);
  const reserved = BigInt(reservedRefundCents);
  const requested = BigInt(requestedCents);
  return allocated >= 0n && reserved >= 0n && requested > 0n && reserved + requested <= allocated;
}