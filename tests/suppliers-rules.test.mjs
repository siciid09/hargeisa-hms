import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSupplierId, parseSupplierFilters, parseSupplierInput } from '../src/modules/suppliers/supplier-rules.mjs';

const valid = {
  code: '  SUP-004  ', name: '  Hargeisa   Medical Supply  ', contactPerson: '  Amina   Ali ',
  phone: '+252 (63) 000-0000', email: 'Orders@Example.org', address: ' Main   Road ', taxNumber: 'TX-42', notes: 'Office hours',
};

test('normalizes Supplier names, codes, contact values, email, and notes', () => {
  assert.deepEqual(parseSupplierInput(valid), {
    code: 'SUP-004', name: 'Hargeisa Medical Supply', contactPerson: 'Amina Ali', phone: '+252 (63) 000-0000',
    email: 'orders@example.org', address: 'Main Road', taxNumber: 'TX-42', notes: 'Office hours',
  });
});

test('requires a nonblank name and rejects malformed email', () => {
  assert.throws(() => parseSupplierInput({ ...valid, name: '  ' }), /Supplier name is required/);
  assert.throws(() => parseSupplierInput({ name: 'Valid Supplier', email: 'not-an-email' }), /valid email/);
});

test('optional empty contact values normalize to null', () => {
  const result = parseSupplierInput({ name: 'Supplier', code: '', phone: '', email: null, address: '' });
  assert.equal(result.code, null);
  assert.equal(result.phone, null);
  assert.equal(result.email, null);
  assert.equal(result.address, null);
});

test('normalizes partial updates and rejects empty patches', () => {
  assert.deepEqual(parseSupplierInput({ phone: ' 555 ' }, { partial: true }), { phone: '555' });
  assert.throws(() => parseSupplierInput({}, { partial: true }), /At least one/);
});

test('rejects organization, status, and actor spoofing fields', () => {
  for (const key of ['organizationId', 'organization_id', 'status', 'createdBy', 'updated_by', 'actorId']) {
    assert.throws(() => parseSupplierInput({ name: 'Supplier', [key]: 'spoofed' }), /managed by the server/);
  }
});

test('rejects unknown fields and non-object payloads', () => {
  assert.throws(() => parseSupplierInput({ name: 'Supplier', metadata: { rogue: true } }), /Unsupported Supplier field/);
  assert.throws(() => parseSupplierInput([]), /JSON object/);
});

test('enforces length, control-character, and code format bounds', () => {
  assert.throws(() => parseSupplierInput({ name: 'x'.repeat(201) }), /200 characters/);
  assert.throws(() => parseSupplierInput({ name: 'Supplier\nName' }), /control characters/);
  assert.throws(() => parseSupplierInput({ name: 'Supplier', code: 'SUP PLIER' }), /cannot contain spaces/);
});

test('validates supplier identifiers', () => {
  assert.equal(normalizeSupplierId('4c1bf486-5c56-4b1c-9f05-5d814a1c5321'), '4c1bf486-5c56-4b1c-9f05-5d814a1c5321');
  assert.throws(() => normalizeSupplierId('supplier-1'), /valid supplier identifier/);
});

test('bounds pagination and validates status filters', () => {
  assert.deepEqual(parseSupplierFilters(new URLSearchParams('limit=10&offset=20&search=clinic&status=active')),
    { limit: 10, offset: 20, search: 'clinic', status: 'active' });
  assert.throws(() => parseSupplierFilters(new URLSearchParams('limit=101')), /Limit/);
  assert.throws(() => parseSupplierFilters(new URLSearchParams('offset=-1')), /Offset/);
  assert.throws(() => parseSupplierFilters(new URLSearchParams('status=paused')), /active or inactive/);
});
