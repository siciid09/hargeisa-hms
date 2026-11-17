// Unit tests for mapping PostgreSQL client-caused errors to 4xx in errorResponse
// (src/lib/response.ts), without leaking database details.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/response-database-errors.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { errorResponse, mapDatabaseClientError } = await import('../src/lib/response.ts');
const pgError = (code, extra = {}) => Object.assign(new Error(`internal detail for ${code} on hms.secret_table "constraint_x"`), { code, severity: 'ERROR', table: 'secret_table', constraint: 'constraint_x', ...extra });

test('malformed identifiers become 400 instead of 500', async () => {
  const response = errorResponse(pgError('22P02'));
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'ValidationError');
  assert.doesNotMatch(JSON.stringify(body), /secret_table|constraint_x|internal detail/);
});

test('duplicates are 409; references, required values and checks are 400', () => {
  assert.equal(mapDatabaseClientError(pgError('23505')).status, 409);
  for (const code of ['23503', '23502', '23514', '22007', '22008', '22003', '22001']) {
    assert.equal(mapDatabaseClientError(pgError(code)).status, 400, code);
  }
});

test('server-side failures stay 500', async () => {
  for (const code of ['42501', '40001', '57014', '53300', 'XX000']) {
    assert.equal(mapDatabaseClientError(pgError(code)), null, code);
    assert.equal(errorResponse(pgError(code)).status, 500, code);
  }
});

test('non-database errors with a code field are not mistaken for SQLSTATEs', async () => {
  assert.equal(mapDatabaseClientError(Object.assign(new Error('x'), { code: 'ECONNRESET' })), null);
  assert.equal(mapDatabaseClientError(Object.assign(new Error('x'), { code: '22P02' })), null, 'needs a pg severity');
  assert.equal(mapDatabaseClientError(null), null);
  assert.equal(errorResponse(new Error('boom')).status, 500);
});

// Role walkthrough 2026-11-17: setting a second active price for a service returned 500
// because the trigger's RAISE EXCEPTION (P0001) was not mapped.
test('business-rule exceptions raised by hms triggers become 409 with their message', async () => {
  const rule = Object.assign(new Error('Overlapping active prices are not allowed for the same service and currency'),
    { code: 'P0001', severity: 'ERROR', where: 'PL/pgSQL function hms.billing_validate_pricing() line 12 at RAISE' });
  const mapped = mapDatabaseClientError(rule);
  assert.deepEqual(mapped, { status: 409, code: 'ConflictError', message: 'Overlapping active prices are not allowed for the same service and currency' });
  const response = errorResponse(rule);
  assert.equal(response.status, 409);
  assert.match((await response.json()).error.message, /Overlapping active prices/);
});

test('P0001 from outside hms, or wrapping another error, stays 500', () => {
  assert.equal(mapDatabaseClientError(Object.assign(new Error('storage.search made no progress'), { code: 'P0001', severity: 'ERROR', where: 'PL/pgSQL function storage.search() line 3 at RAISE' })), null);
  assert.equal(mapDatabaseClientError(Object.assign(new Error('Failed to process the row: boom'), { code: 'P0001', severity: 'ERROR', where: 'PL/pgSQL function hms.x() line 1 at RAISE' })), null);
  assert.equal(mapDatabaseClientError(Object.assign(new Error('no where'), { code: 'P0001', severity: 'ERROR' })), null);
});
