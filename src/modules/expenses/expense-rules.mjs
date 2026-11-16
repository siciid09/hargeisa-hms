export const EXPENSE_CATEGORIES = Object.freeze([
  'Utilities', 'Rent', 'Supplies', 'Maintenance',
  'Transport', 'Equipment', 'Services', 'Other',
]);

export const EXPENSE_PAYMENT_METHODS = Object.freeze([
  'CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER',
]);

export const EXPENSE_STATUSES = Object.freeze([
  'draft', 'submitted', 'approved', 'rejected', 'cancelled', 'paid', 'voided',
]);

const MONEY_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DRAFT_FIELDS = new Set([
  'category', 'description', 'amount', 'currency', 'expenseDate',
  'facilityId', 'departmentId', 'supplierId', 'paymentMethod',
  'referenceNumber', 'metadata',
]);
const SERVER_FIELDS = new Set([
  'id', 'organizationid', 'orgid', 'tenantid', 'expensenumber',
  'createdby', 'approvedby', 'submittedby', 'rejectedby',
  'cancelledby', 'paidby', 'voidedby', 'status',
  'correctedfromexpenseid', 'updatedat', 'createdat',
]);

function fail(message) {
  throw new TypeError(message);
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

export function parseExpenseMoneyCents(value) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    fail('Amount must be a non-negative decimal string with at most two fractional digits.');
  }
  const [whole, fractional = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fractional.padEnd(2, '0'));
}

export function formatExpenseMoney(cents) {
  const value = BigInt(cents);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const formatted = String(absolute / 100n) + '.' + String(absolute % 100n).padStart(2, '0');
  return negative ? '-' + formatted : formatted;
}

export function normalizeExpenseAmount(value) {
  return formatExpenseMoney(parseExpenseMoneyCents(value));
}

export function normalizeExpenseCurrency(value = 'USD') {
  if (typeof value !== 'string') fail('Currency must be a three-letter ISO currency code.');
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) fail('Currency must be a three-letter ISO currency code.');
  return code;
}

export function normalizeExpenseCategory(value) {
  if (typeof value !== 'string' || !EXPENSE_CATEGORIES.includes(value)) {
    fail('Choose a supported Expense category.');
  }
  return value;
}

export function normalizeExpensePaymentMethod(value, { optional = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    fail('Choose a payment method.');
  }
  if (typeof value !== 'string') fail('Choose a supported payment method.');
  const method = value.trim().toUpperCase();
  if (!EXPENSE_PAYMENT_METHODS.includes(method)) fail('Choose a supported payment method.');
  return method;
}

export function normalizeExpenseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail('Expense date must use YYYY-MM-DD format.');
  }
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    fail('Expense date is not a valid calendar date.');
  }
  return value;
}

export function normalizeExpenseId(value, label = 'identifier') {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) fail('A valid ' + label + ' is required.');
  return value;
}

export function normalizeExpenseText(value, label, maxLength = 500) {
  if (typeof value !== 'string') fail(label + ' is required.');
  const text = value.trim();
  if (!text || text.length > maxLength) fail(label + ' is required and must be at most ' + maxLength + ' characters.');
  return text;
}

export function normalizeExpenseOptionalText(value, label, maxLength = 500) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) fail(label + ' exceeds the allowed length.');
  return value.trim() || null;
}

export function normalizeExpenseMetadata(value) {
  if (value === undefined || value === null) return {};
  if (!plainObject(value)) fail('Metadata must be a JSON object.');
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    fail('Metadata must be a valid JSON object.');
  }
  if (new TextEncoder().encode(serialized).length > 8192) fail('Metadata is too large.');
  return JSON.parse(serialized);
}

export function assertNoServerManagedExpenseFields(input) {
  if (!plainObject(input)) fail('Request body must be a JSON object.');
  for (const key of Object.keys(input)) {
    const normalized = key.toLowerCase().replaceAll('_', '').replaceAll('-', '');
    if (SERVER_FIELDS.has(normalized)) fail(key + ' is managed by the server and cannot be supplied.');
  }
}

function validateDraftKeys(input, { partial = false } = {}) {
  assertNoServerManagedExpenseFields(input);
  const unknown = Object.keys(input).filter((key) => !DRAFT_FIELDS.has(key));
  if (unknown.length) fail('Unsupported Expense field: ' + unknown[0] + '.');
  if (!partial) {
    for (const key of ['category', 'description', 'amount', 'expenseDate']) {
      if (!Object.hasOwn(input, key)) fail(key + ' is required.');
    }
  } else if (!Object.keys(input).length) {
    fail('Provide at least one draft field to update.');
  }
}

export function parseExpenseDraft(input, { partial = false } = {}) {
  validateDraftKeys(input, { partial });
  const result = {};
  if (!partial || Object.hasOwn(input, 'category')) result.category = normalizeExpenseCategory(input.category);
  if (!partial || Object.hasOwn(input, 'description')) result.description = normalizeExpenseText(input.description, 'Description', 2000);
  if (!partial || Object.hasOwn(input, 'amount')) result.amount = normalizeExpenseAmount(input.amount);
  if (!partial || Object.hasOwn(input, 'currency')) result.currency = normalizeExpenseCurrency(input.currency ?? 'USD');
  if (!partial || Object.hasOwn(input, 'expenseDate')) result.expenseDate = normalizeExpenseDate(input.expenseDate);
  for (const field of ['facilityId', 'departmentId', 'supplierId']) {
    if (!partial || Object.hasOwn(input, field)) {
      result[field] = input[field] === null || input[field] === '' || input[field] === undefined
        ? null
        : normalizeExpenseId(input[field], field);
    }
  }
  if (!partial || Object.hasOwn(input, 'paymentMethod')) {
    result.paymentMethod = normalizeExpensePaymentMethod(input.paymentMethod);
  }
  if (!partial || Object.hasOwn(input, 'referenceNumber')) {
    result.referenceNumber = normalizeExpenseOptionalText(input.referenceNumber, 'Reference number', 160);
  }
  if (!partial || Object.hasOwn(input, 'metadata')) result.metadata = normalizeExpenseMetadata(input.metadata);
  return result;
}

export function parseExpenseCorrection(input) {
  assertNoServerManagedExpenseFields(input);
  const reason = normalizeExpenseText(input.reason, 'Correction reason', 1000);
  const values = Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'reason'));
  return { ...parseExpenseDraft(values), reason };
}

export function parseExpenseReason(input, label = 'Reason') {
  assertNoServerManagedExpenseFields(input);
  if (Object.keys(input).some((key) => key !== 'reason')) fail('Only a reason is accepted for this action.');
  return normalizeExpenseText(input.reason, label, 1000);
}

export function parseExpensePayment(input) {
  assertNoServerManagedExpenseFields(input);
  if (Object.keys(input).some((key) => key !== 'paymentMethod' && key !== 'referenceNumber')) {
    fail('Unsupported Expense payment field.');
  }
  return {
    paymentMethod: normalizeExpensePaymentMethod(input.paymentMethod, { optional: false }),
    referenceNumber: normalizeExpenseOptionalText(input.referenceNumber, 'Payment reference', 160),
  };
}

export function parseExpenseFilters(params) {
  const limitValue = Number(params.get('limit') ?? '25');
  const offsetValue = Number(params.get('offset') ?? '0');
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 100) fail('Limit must be an integer from 1 to 100.');
  if (!Number.isInteger(offsetValue) || offsetValue < 0 || offsetValue > 1000000) fail('Offset must be a non-negative integer.');
  const search = params.get('search')?.trim() ?? '';
  if (search.length > 120) fail('Search text must be at most 120 characters.');
  const status = params.get('status') || undefined;
  if (status && !EXPENSE_STATUSES.includes(status)) fail('Choose a supported Expense status.');
  const category = params.get('category') || undefined;
  if (category) normalizeExpenseCategory(category);
  const dateFrom = params.get('dateFrom') || undefined;
  const dateTo = params.get('dateTo') || undefined;
  if (dateFrom) normalizeExpenseDate(dateFrom);
  if (dateTo) normalizeExpenseDate(dateTo);
  if (dateFrom && dateTo && dateFrom > dateTo) fail('Start date cannot be later than end date.');
  const supplierId = params.get('supplierId') || undefined;
  const departmentId = params.get('departmentId') || undefined;
  if (supplierId) normalizeExpenseId(supplierId, 'supplier identifier');
  if (departmentId) normalizeExpenseId(departmentId, 'department identifier');
  return { limit: limitValue, offset: offsetValue, search: search || undefined, status, category, dateFrom, dateTo, supplierId, departmentId };
}

export function canTransitionExpense(status, action) {
  const allowed = {
    submit: { from: ['draft'], to: 'submitted' },
    approve: { from: ['submitted'], to: 'approved' },
    reject: { from: ['submitted'], to: 'rejected' },
    cancel: { from: ['draft', 'submitted'], to: 'cancelled' },
    pay: { from: ['approved'], to: 'paid' },
    void: { from: ['approved', 'paid'], to: 'voided' },
    correct: { from: ['approved', 'paid'], to: 'voided' },
  };
  const transition = allowed[action];
  if (!transition || !transition.from.includes(status)) return null;
  return transition.to;
}
