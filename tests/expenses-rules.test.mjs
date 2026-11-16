import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_STATUSES,
  assertNoServerManagedExpenseFields,
  canTransitionExpense,
  formatExpenseMoney,
  normalizeExpenseAmount,
  normalizeExpenseCategory,
  normalizeExpenseCurrency,
  normalizeExpenseDate,
  normalizeExpenseId,
  normalizeExpenseMetadata,
  normalizeExpensePaymentMethod,
  parseExpenseCorrection,
  parseExpenseDraft,
  parseExpenseFilters,
  parseExpenseMoneyCents,
  parseExpensePayment,
  parseExpenseReason,
} from '../src/modules/expenses/expense-rules.mjs';

const draft = () => ({category:'Supplies',description:'Synthetic office supplies',amount:'13.20',expenseDate:'2026-09-29'});

test('Expense money stays decimal-safe and enforces numeric(14,2) input bounds', () => {
  assert.equal(parseExpenseMoneyCents('0'),0n);
  assert.equal(parseExpenseMoneyCents('13.2'),1320n);
  assert.equal(parseExpenseMoneyCents('999999999999.99'),99999999999999n);
  assert.throws(()=>normalizeExpenseAmount('000'),/decimal string/); // leading zeroes are intentionally invalid
});

test('money format and parsing reject floats, signs, exponent notation and excess scale', () => {
  assert.equal(formatExpenseMoney(1320n),'13.20');
  assert.equal(formatExpenseMoney(-5n),'-0.05');
  for (const invalid of [13.2,-1,'-1.00','01.00','1.001','1e3','1000000000000.00','']) {
    assert.throws(()=>parseExpenseMoneyCents(invalid));
  }
});

test('categories, currency and payment methods use bounded vocabularies', () => {
  assert.deepEqual([...EXPENSE_CATEGORIES],['Utilities','Rent','Supplies','Maintenance','Transport','Equipment','Services','Other']);
  assert.deepEqual([...EXPENSE_PAYMENT_METHODS],['CASH','BANK_TRANSFER','MOBILE_MONEY','CARD','OTHER']);
  assert.deepEqual([...EXPENSE_STATUSES],['draft','submitted','approved','rejected','cancelled','paid','voided']);
  assert.equal(normalizeExpenseCategory('Rent'),'Rent');
  assert.throws(()=>normalizeExpenseCategory('Payroll'),/supported Expense category/);
  assert.equal(normalizeExpenseCurrency('usd'),'USD');
  for (const invalid of ['US','USDD','1SD','USD;DROP']) assert.throws(()=>normalizeExpenseCurrency(invalid));
  assert.equal(normalizeExpensePaymentMethod(undefined),null);
  assert.equal(normalizeExpensePaymentMethod('mobile_money'),'MOBILE_MONEY');
  assert.throws(()=>normalizeExpensePaymentMethod('cheque'),/supported payment method/);
});

test('dates and UUID references are strict and normalized', () => {
  assert.equal(normalizeExpenseDate('2024-02-29'),'2024-02-29');
  for (const invalid of ['2025-02-29','2026-1-01','2026-09-31','2026-09-29T00:00:00Z']) assert.throws(()=>normalizeExpenseDate(invalid));
  assert.equal(normalizeExpenseId('5a9873ba-4afd-4bca-9c25-147659bc5e0a'),'5a9873ba-4afd-4bca-9c25-147659bc5e0a');
  assert.throws(()=>normalizeExpenseId('not-a-uuid'));
});

test('draft creation applies defaults and rejects server-owned or unknown fields', () => {
  const parsed=parseExpenseDraft(draft());
  assert.equal(parsed.currency,'USD');
  assert.equal(parsed.status,undefined);
  assert.equal(parsed.createdBy,undefined);
  assert.equal(parsed.facilityId,null);
  assert.equal(parsed.metadata && Object.keys(parsed.metadata).length,0);
  for (const field of ['organization_id','createdBy','approved_by','expense-number','status']) {
    assert.throws(()=>parseExpenseDraft({...draft(),[field]:'spoof'}),/managed by the server/);
  }
  assert.throws(()=>parseExpenseDraft({...draft(),unexpected:true}),/Unsupported Expense field/);
  assert.throws(()=>parseExpenseDraft({description:'missing required values'}),/category is required/);
});

test('draft updates must be nonempty, partial and limited to editable fields', () => {
  assert.deepEqual(parseExpenseDraft({amount:'1.20'},{partial:true}),{amount:'1.20'});
  assert.throws(()=>parseExpenseDraft({}, {partial:true}),/at least one/);
  assert.throws(()=>parseExpenseDraft({approvedAt:'2026-01-01'},{partial:true}),/Unsupported Expense field/);
});

test('correction requires a reason and a complete replacement draft', () => {
  const correction=parseExpenseCorrection({...draft(),reason:'Original vendor invoice was entered incorrectly.'});
  assert.equal(correction.reason,'Original vendor invoice was entered incorrectly.');
  assert.equal(correction.amount,'13.20');
  assert.throws(()=>parseExpenseCorrection({...draft(),reason:'  '}),/Correction reason is required/);
  assert.throws(()=>parseExpenseCorrection({reason:'Missing replacement fields'}),/category is required/);
});

test('rejection, cancellation and void reasons are required and bounded', () => {
  assert.equal(parseExpenseReason({reason:'Duplicate entry'},'Rejection reason'),'Duplicate entry');
  assert.throws(()=>parseExpenseReason({reason:' '}),/Reason is required/);
  assert.throws(()=>parseExpenseReason({reason:'Need to fix',status:'approved'}),/managed by the server/);
  assert.throws(()=>parseExpenseReason({reason:'x'.repeat(1001)}),/at most 1000/);
});

test('payment actions require a supported disbursement method and allow a bounded reference', () => {
  assert.deepEqual(parseExpensePayment({paymentMethod:'cash',referenceNumber:'REF-04'}),{paymentMethod:'CASH',referenceNumber:'REF-04'});
  assert.throws(()=>parseExpensePayment({paymentMethod:'cash',paidBy:'spoof'}),/managed by the server/);
  assert.throws(()=>parseExpensePayment({paymentMethod:''}),/Choose a payment method/);
});

test('metadata is a small plain JSON object, not arbitrary serialized content', () => {
  assert.deepEqual(normalizeExpenseMetadata({source:'synthetic'}),{source:'synthetic'});
  for (const invalid of [[], 'text', 7, {payload:'x'.repeat(9000)}]) assert.throws(()=>normalizeExpenseMetadata(invalid));
});

test('Expense list filters validate pagination, dates, values and preserve safe search text', () => {
  const filters=parseExpenseFilters(new URLSearchParams('search=%25_%27%3Bselect&status=draft&category=Rent&dateFrom=2026-01-01&dateTo=2026-12-31&limit=50&offset=25'));
  assert.equal(filters.search,"%_';select");
  assert.equal(filters.limit,50);
  assert.equal(filters.offset,25);
  assert.throws(()=>parseExpenseFilters(new URLSearchParams('limit=101')),/Limit/);
  assert.throws(()=>parseExpenseFilters(new URLSearchParams('offset=-1')),/Offset/);
  assert.throws(()=>parseExpenseFilters(new URLSearchParams('status=paid-ish')),/supported Expense status/);
  assert.throws(()=>parseExpenseFilters(new URLSearchParams('dateFrom=2026-12-31&dateTo=2026-01-01')),/later than end date/);
});

test('workflow allows only the reviewed forward transitions', () => {
  const allowed=[['draft','submit','submitted'],['draft','cancel','cancelled'],['submitted','approve','approved'],['submitted','reject','rejected'],['submitted','cancel','cancelled'],['approved','pay','paid'],['approved','void','voided'],['paid','void','voided'],['paid','correct','voided'],['approved','correct','voided']];
  for (const [status,action,expected] of allowed) assert.equal(canTransitionExpense(status,action),expected);
  for (const [status,action] of [['draft','approve'],['draft','pay'],['submitted','pay'],['rejected','approve'],['cancelled','submit'],['paid','pay'],['voided','correct'],['paid','update'],['draft','delete']]) assert.equal(canTransitionExpense(status,action),null);
});

test('server-managed field detection treats camel, snake and separator variants alike', () => {
  for (const field of ['organizationId','organization_id','created-by','approved_by','expenseNumber','status']) {
    assert.throws(()=>assertNoServerManagedExpenseFields({[field]:'spoof'}),/managed by the server/);
  }
  assert.throws(()=>assertNoServerManagedExpenseFields(null),/JSON object/);
});
