export const SUPPLIER_STATUSES = Object.freeze(['active', 'inactive']);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WRITE_FIELDS = new Set(['code', 'name', 'contactPerson', 'phone', 'email', 'address', 'taxNumber', 'notes']);
const SERVER_FIELDS = new Set([
  'id', 'organizationid', 'orgid', 'tenantid', 'status', 'active',
  'createdby', 'updatedby', 'createdat', 'updatedat', 'actorid', 'authuserid', 'userid',
]);

function fail(message) {
  throw new TypeError(message);
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function normalizedOptional(value, label, maximum, transform = (input) => input) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') fail(`${label} must be text.`);
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(`${label} contains unsupported control characters.`);
  const result = transform(value.trim());
  if (!result) return null;
  if (result.length > maximum) fail(`${label} must be ${maximum} characters or fewer.`);
  if (/[\u0000-\u001f\u007f]/.test(result)) fail(`${label} contains unsupported control characters.`);
  return result;
}

function normalizeName(value) {
  if (typeof value !== 'string') fail('Supplier name is required.');
  if (/[\u0000-\u001f\u007f]/.test(value)) fail('Supplier name contains unsupported control characters.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) fail('Supplier name is required.');
  if (name.length > 200) fail('Supplier name must be 200 characters or fewer.');
  if (/[\u0000-\u001f\u007f]/.test(name)) fail('Supplier name contains unsupported control characters.');
  return name;
}

export function normalizeSupplierId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) fail('A valid supplier identifier is required.');
  return value;
}

export function assertNoSupplierServerFields(input) {
  if (!plainObject(input)) fail('Supplier data must be a JSON object.');
  for (const key of Object.keys(input)) {
    const normalized = key.toLowerCase().replaceAll('_', '').replaceAll('-', '');
    if (SERVER_FIELDS.has(normalized)) fail(`The ${key} field is managed by the server.`);
  }
}

export function parseSupplierInput(input, { partial = false } = {}) {
  assertNoSupplierServerFields(input);
  const unknown = Object.keys(input).filter((key) => !WRITE_FIELDS.has(key));
  if (unknown.length) fail(`Unsupported Supplier field: ${unknown[0]}.`);
  if (!partial && !Object.hasOwn(input, 'name')) fail('Supplier name is required.');
  if (partial && Object.keys(input).length === 0) fail('At least one Supplier field must be provided.');

  const result = {};
  if (!partial || Object.hasOwn(input, 'name')) result.name = normalizeName(input.name);

  if (!partial || Object.hasOwn(input, 'code')) {
    result.code = normalizedOptional(input.code, 'Supplier code', 80, (value) => value.toUpperCase());
    if (result.code && /\s/.test(result.code)) fail('Supplier code cannot contain spaces.');
  }
  if (!partial || Object.hasOwn(input, 'contactPerson')) result.contactPerson = normalizedOptional(input.contactPerson, 'Contact person', 160, (value) => value.replace(/\s+/g, ' '));
  if (!partial || Object.hasOwn(input, 'phone')) result.phone = normalizedOptional(input.phone, 'Phone', 50);
  if (!partial || Object.hasOwn(input, 'email')) {
    result.email = normalizedOptional(input.email, 'Email', 254, (value) => value.toLowerCase());
    if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail('Enter a valid email address.');
  }
  if (!partial || Object.hasOwn(input, 'address')) result.address = normalizedOptional(input.address, 'Address', 800, (value) => value.replace(/\s+/g, ' '));
  if (!partial || Object.hasOwn(input, 'taxNumber')) result.taxNumber = normalizedOptional(input.taxNumber, 'Tax number', 100);
  if (!partial || Object.hasOwn(input, 'notes')) result.notes = normalizedOptional(input.notes, 'Notes', 4000);

  return result;
}

export function parseSupplierFilters(params) {
  const rawLimit = params.get('limit') || '25';
  const rawOffset = params.get('offset') || '0';
  const limit = Number(rawLimit);
  const offset = Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('Limit must be an integer from 1 to 100.');
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) fail('Offset must be a non-negative integer no greater than 1000000.');
  const search = (params.get('search') || '').trim().replace(/\s+/g, ' ');
  if (search.length > 120) fail('Search must be 120 characters or fewer.');
  const rawStatus = params.get('status') || '';
  if (rawStatus && !SUPPLIER_STATUSES.includes(rawStatus)) fail('Status must be active or inactive.');
  return { limit, offset, search: search || undefined, status: rawStatus || undefined };
}
