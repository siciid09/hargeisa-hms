// Unit test for the configurable PostgreSQL connect timeout (src/lib/database-config.ts).
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/database-config.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { DEFAULT_CONNECT_TIMEOUT_MS, resolveConnectTimeoutMs } = await import('../src/lib/database-config.ts');

test('defaults to 10 seconds when unset, empty or invalid', () => {
  assert.equal(DEFAULT_CONNECT_TIMEOUT_MS, 10_000);
  for (const raw of [undefined, '', '  ', 'abc', '-5', '2.5', '10s']) {
    assert.equal(resolveConnectTimeoutMs(raw), 10_000, String(raw));
  }
});

test('accepts whole milliseconds and clamps to 1s-60s', () => {
  assert.equal(resolveConnectTimeoutMs('15000'), 15_000);
  assert.equal(resolveConnectTimeoutMs(' 4000 '), 4_000);
  assert.equal(resolveConnectTimeoutMs('0'), 1_000);
  assert.equal(resolveConnectTimeoutMs('500'), 1_000);
  assert.equal(resolveConnectTimeoutMs('999999'), 60_000);
});

test('the pool uses the configurable timeout, not a hard-coded value', async () => {
  const source = await readFile('src/lib/database.ts', 'utf8');
  assert.match(source, /connectionTimeoutMillis:\s*resolveConnectTimeoutMs\(process\.env\.DATABASE_CONNECT_TIMEOUT_MS\)/);
  assert.doesNotMatch(source, /connectionTimeoutMillis:\s*\d/);
});

test('the pool has an error listener so dropped idle connections cannot crash the process', async () => {
  const source = await readFile('src/lib/database.ts', 'utf8');
  assert.match(source, /withIdleErrorHandler\(new Pool\(/);
  assert.match(source, /created\.on\('error'/);
});
