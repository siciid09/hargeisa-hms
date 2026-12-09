// Unit test for the configurable PostgreSQL connect timeout (src/lib/database-config.ts).
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/database-config.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { DEFAULT_CONNECT_TIMEOUT_MS, resolveConnectTimeoutMs, resolveDatabaseCa } = await import('../src/lib/database-config.ts');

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

// 2026-11-23: the Supabase session pooler allows 15 clients shared with the patient app; when it
// is full a request failed at once with a 500 (EMAXCONNSESSION on /api/v1/medical-gas/snapshot).
const { connectWithRetry, isRetryableConnectError } = await import('../src/lib/database-config.ts');

test('pooler-full and connect timeouts are retried; query errors are not', () => {
  assert.equal(isRetryableConnectError(new Error('(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15')), true);
  assert.equal(isRetryableConnectError(new Error('timeout exceeded when trying to connect')), true);
  assert.equal(isRetryableConnectError(new Error('Connection terminated due to connection timeout')), true);
  assert.equal(isRetryableConnectError(Object.assign(new Error('read'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryableConnectError(new Error('duplicate key value violates unique constraint')), false);
  assert.equal(isRetryableConnectError(new Error('relation "hms.x" does not exist')), false);
});

test('connectWithRetry waits and tries again until the pooler has room', async () => {
  let calls = 0; const waits = [];
  const client = await connectWithRetry(async () => { calls++; if (calls < 3) throw new Error('(EMAXCONNSESSION) max clients reached'); return 'client'; }, [10, 20, 30], async (ms) => { waits.push(ms); });
  assert.equal(client, 'client'); assert.equal(calls, 3); assert.deepEqual(waits, [10, 20]);
});

test('connectWithRetry gives up after the last delay and never retries other errors', async () => {
  let calls = 0;
  await assert.rejects(connectWithRetry(async () => { calls++; throw new Error('max clients reached'); }, [1, 1], async () => {}), /max clients/);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(connectWithRetry(async () => { calls++; throw new Error('syntax error'); }, [1, 1], async () => {}), /syntax/);
  assert.equal(calls, 1);
});

test('every connection the app opens goes through the retry', async () => {
  const source = await readFile('src/lib/database.ts', 'utf8');
  assert.doesNotMatch(source, /=\s*await pool\.connect\(\)/);
  assert.equal(source.match(/connectWithRetry\(\(\) => pool\.connect\(\)\)/g)?.length, 2);
});

const { resolveAppDatabaseUrl, resolvePoolMax } = await import('../src/lib/database-config.ts');

test('the app may use its own connection string; migrations and backups keep DATABASE_URL', async () => {
  assert.equal(resolveAppDatabaseUrl({ DATABASE_URL: 'session' }), 'session');
  assert.equal(resolveAppDatabaseUrl({ DATABASE_URL: 'session', DATABASE_APP_URL: '  ' }), 'session');
  assert.equal(resolveAppDatabaseUrl({ DATABASE_URL: 'session', DATABASE_APP_URL: 'transaction' }), 'transaction');
  const source = await readFile('src/lib/database.ts', 'utf8');
  assert.match(source, /connectionString: appDatabaseUrl/);
  assert.match(await readFile('scripts/backup-db.ps1', 'utf8'), /\^DATABASE_URL=/);
});

test('pool size is configurable, default 10, clamped 1-50', () => {
  assert.equal(resolvePoolMax(undefined), 10);
  assert.equal(resolvePoolMax('abc'), 10);
  assert.equal(resolvePoolMax('25'), 25);
  assert.equal(resolvePoolMax('0'), 1);
  assert.equal(resolvePoolMax('500'), 50);
});

const PEM = '-----BEGIN CERTIFICATE-----\nMIIBtest\n-----END CERTIFICATE-----';
const noFiles = { exists: () => false, read: () => { throw new Error('no file'); } };

test('the CA comes from DATABASE_CA_CERT as PEM, PEM with backslash-n, or base64', () => {
  assert.equal(resolveDatabaseCa({ DATABASE_CA_CERT: PEM }, noFiles, 'x'), PEM);
  assert.equal(resolveDatabaseCa({ DATABASE_CA_CERT: PEM.replaceAll('\n', '\\n') }, noFiles, 'x'), PEM);
  assert.equal(resolveDatabaseCa({ DATABASE_CA_CERT: Buffer.from(PEM).toString('base64') }, noFiles, 'x'), PEM);
});

test('a DATABASE_CA_CERT that is not a certificate is refused, never ignored', () => {
  assert.throws(() => resolveDatabaseCa({ DATABASE_CA_CERT: 'not a certificate' }, noFiles, 'x'), /not a PEM certificate/);
});

test('without DATABASE_CA_CERT the file settings still work', () => {
  const files = { exists: (p) => p === 'bundled' || p === 'custom', read: (p) => `file:${p}` };
  assert.equal(resolveDatabaseCa({}, files, 'bundled'), 'file:bundled');
  assert.equal(resolveDatabaseCa({ DATABASE_CA_FILE: 'custom' }, files, 'bundled'), 'file:custom');
  assert.equal(resolveDatabaseCa({}, noFiles, 'bundled'), undefined);
  assert.throws(() => resolveDatabaseCa({ DATABASE_CA_FILE: 'missing' }, files, 'bundled'), /cannot be read/);
  assert.equal(resolveDatabaseCa({ DATABASE_CA_CERT: PEM, DATABASE_CA_FILE: 'custom' }, files, 'bundled'), PEM);
});

test('the pool is small on Vercel unless DATABASE_POOL_MAX says otherwise', () => {
  assert.equal(resolvePoolMax(undefined), 10);
  assert.equal(resolvePoolMax(undefined, true), 3);
  assert.equal(resolvePoolMax('8', true), 8);
  assert.equal(resolvePoolMax('x', true), 3);
});

test('database.ts verifies the certificate and has no way to turn checking off', async () => {
  const source = await readFile('src/lib/database.ts', 'utf8');
  assert.match(source, /rejectUnauthorized: true/);
  assert.doesNotMatch(source, /rejectUnauthorized: false|NODE_TLS_REJECT_UNAUTHORIZED/);
  assert.match(source, /resolvePoolMax\(process\.env\.DATABASE_POOL_MAX, Boolean\(process\.env\.VERCEL\)\)/);
});
