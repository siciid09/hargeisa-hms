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
