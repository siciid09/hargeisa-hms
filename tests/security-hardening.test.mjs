// Security hardening tests (no database, no network): login/registration rate limiting,
// the /api/v1 front-door proxy, security headers, migration contract, and that browser code
// never reads server secrets.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/security-hardening.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'https://example.supabase.co';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;

// In-memory stand-in for hms.auth_rate_limits that follows the same SQL semantics.
const rows = new Map();
let now = Date.parse('2026-11-18T10:00:00Z');
let failDb = false;
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      if (failDb) { const e = new Error('relation "hms.auth_rate_limits" does not exist'); e.code = '42P01'; throw e; }
      if (/^\s*SELECT CEIL/.test(text)) {
        const locks = values[0].map((b) => rows.get(b)?.lockedUntil ?? 0).filter((t) => t > now);
        return { rows: [{ retry: locks.length ? String(Math.ceil((Math.max(...locks) - now) / 1000)) : null }] };
      }
      if (/INSERT INTO hms\.auth_rate_limits/.test(text)) {
        const [bucket, limit, windowMin, lockMin] = values;
        const r = rows.get(bucket);
        const reset = !r || r.windowStart < now - windowMin * 60000;
        const failures = reset ? 1 : r.failures + 1;
        const next = { failures, windowStart: reset ? now : r.windowStart, lockedUntil: failures >= limit ? now + lockMin * 60000 : r?.lockedUntil ?? 0 };
        rows.set(bucket, next);
        return { rows: [{ failures, locked: next.lockedUntil > now }] };
      }
      if (/^DELETE FROM hms\.auth_rate_limits WHERE bucket/.test(text)) { rows.delete(values[0]); return { rows: [] }; }
      if (/DELETE FROM hms\.auth_rate_limits WHERE updated_at/.test(text)) return { rows: [] };
      throw new Error('unexpected SQL ' + text.slice(0, 60));
    },
    transaction: async (fn) => fn({}),
  },
});
const rl = await import('../src/lib/login-rate-limit.ts');
const { isPublicApiRequest, proxy } = await import('../src/proxy.ts');
const req = (ip, extra = {}) => ({ headers: new Headers({ ...(ip ? { 'x-forwarded-for': `${ip}, 10.0.0.1` } : {}), ...extra }) });
const badPassword = () => Promise.reject(Object.assign(new Error('Invalid login credentials'), { statusCode: 400 }));

test('5 wrong passwords lock that identifier for 15 minutes, with Retry-After seconds', async () => {
  rows.clear();
  for (let i = 0; i < 5; i++) await assert.rejects(rl.guardLogin(req('203.0.113.5'), 'Nurse@Example.test', badPassword), (e) => e.statusCode === 400);
  await assert.rejects(rl.guardLogin(req('203.0.113.9'), ' nurse@example.test ', async () => 'ok'),
    (e) => e.statusCode === 429 && e.details.retryAfterSeconds === 900, 'locked even with the right password, from another IP, any casing');
  await assert.equal(await rl.guardLogin(req('203.0.113.5'), 'someone-else@example.test', async () => 'ok'), 'ok', 'other accounts unaffected');
  now += 15 * 60000 + 1000;
  assert.equal(await rl.guardLogin(req('203.0.113.5'), 'nurse@example.test', async () => 'ok'), 'ok', 'lock expires');
});

test('a successful login clears the identifier counter', async () => {
  rows.clear();
  for (let i = 0; i < 4; i++) await assert.rejects(rl.guardLogin(req('198.51.100.1'), 'doc@example.test', badPassword));
  await rl.guardLogin(req('198.51.100.1'), 'doc@example.test', async () => 'ok');
  for (let i = 0; i < 4; i++) await assert.rejects(rl.guardLogin(req('198.51.100.1'), 'doc@example.test', badPassword), (e) => e.statusCode === 400);
});

test('per-IP limit catches password spraying across many accounts', async () => {
  rows.clear();
  for (let i = 0; i < rl.LOGIN_IP_LIMIT; i++) await assert.rejects(rl.guardLogin(req('192.0.2.77'), `user${i}@example.test`, badPassword), (e) => e.statusCode === 400);
  await assert.rejects(rl.guardLogin(req('192.0.2.77'), 'fresh@example.test', async () => 'ok'), (e) => e.statusCode === 429);
  assert.equal(await rl.guardLogin(req('192.0.2.78'), 'fresh@example.test', async () => 'ok'), 'ok');
});

test('server errors (5xx) are not counted as failed passwords; unknown IP never shares one bucket', async () => {
  rows.clear();
  for (let i = 0; i < 8; i++) await assert.rejects(rl.guardLogin(req('192.0.2.1'), 'x@example.test', () => Promise.reject(Object.assign(new Error('down'), { statusCode: 502 }))));
  assert.equal(rows.size, 0);
  assert.equal(rl.clientIp(req(null)), null);
  assert.equal(rl.clientIp(req(null, { 'x-forwarded-for': '<script>' })), null);
  assert.equal(rl.clientIp(req('2001:db8::1')), '2001:db8::1');
});

test('registration: 10 attempts per IP per hour', async () => {
  rows.clear();
  for (let i = 0; i < rl.REGISTER_IP_LIMIT; i++) await rl.guardRegister(req('203.0.113.50'));
  await assert.rejects(rl.guardRegister(req('203.0.113.50')), (e) => e.statusCode === 429);
  await rl.guardRegister(req('203.0.113.51'));
});

test('buckets are hashed (no email/phone/IP stored) and match the table CHECK constraint', async () => {
  const sql = await readFile('database/migrations/20261026_auth_rate_limits.sql', 'utf8');
  const pattern = new RegExp(sql.match(/bucket ~ '([^']+)'/)[1]);
  for (const b of [rl.identifierBucket('a@b.test'), rl.ipBucket('login', '1.2.3.4'), rl.ipBucket('register', '::1')]) {
    assert.match(b, pattern); assert.doesNotMatch(b, /a@b|1\.2\.3\.4/);
  }
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /DROP |DELETE FROM|UPDATE hms\./);
});

test('limiter failure (table missing) logs and lets login proceed', async () => {
  failDb = true;
  const original = console.error; console.error = () => {};
  try { assert.equal(await rl.guardLogin(req('192.0.2.5'), 'a@example.test', async () => 'ok'), 'ok'); }
  finally { failDb = false; console.error = original; }
});

test('proxy: /api/v1 without a Bearer token gets 401 before any handler; public auth endpoints pass', async () => {
  const call = (method, url, headers = {}) => proxy({ method, nextUrl: new URL(url), headers: new Headers(headers) });
  for (const [m, u] of [['GET', 'http://h/api/v1/patients/search'], ['POST', 'http://h/api/v1/documents/x/actions/retract'], ['GET', 'http://h/api/v1/staff-directory'], ['DELETE', 'http://h/api/v1/inventory/items/1']]) {
    const r = call(m, u);
    assert.equal(r.status, 401, `${m} ${u}`);
    assert.equal((await r.json()).error.code, 'UnauthorizedError'); // same code as every other 401 (error-codes contract)
  }
  assert.equal(call('GET', 'http://h/api/v1/patients/search', { authorization: 'Basic abc' }).status, 401);
  assert.notEqual(call('GET', 'http://h/api/v1/patients/search', { authorization: 'Bearer abc.def' }).status, 401);
  for (const [m, p] of [['POST', '/api/v1/auth/login'], ['POST', '/api/v1/auth/register'], ['POST', '/api/v1/auth/register-with-code'], ['POST', '/api/v1/auth/refresh'], ['POST', '/api/v1/auth/logout'], ['OPTIONS', '/api/v1/patients']]) assert.ok(isPublicApiRequest(m, p), `${m} ${p}`);
  assert.ok(!isPublicApiRequest('GET', '/api/v1/auth/me'));
  assert.ok(!isPublicApiRequest('GET', '/api/v1/auth/login'));
});

test('security headers: CSP locks framing/plugins/base/forms; HSTS, nosniff, DENY; API not cached', async () => {
  process.env.NODE_ENV = 'production';
  const cfg = await import(`../next.config.ts?prod=${Date.now()}`);
  const csp = cfg.contentSecurityPolicy;
  for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", 'upgrade-insecure-requests']) assert.ok(csp.includes(d), d);
  assert.ok(!csp.includes('unsafe-eval'), 'no eval in production');
  assert.match(csp, /connect-src 'self' https:\/\/[a-z0-9.-]+supabase\.co/);
  const headers = Object.fromEntries(cfg.securityHeaders.map((h) => [h.key, h.value]));
  assert.match(headers['Strict-Transport-Security'], /max-age=\d{8}/);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  const routes = await cfg.default.headers();
  assert.ok(routes.some((r) => r.source === '/api/:path*' && r.headers.some((h) => h.key === 'Cache-Control' && h.value === 'no-store')));
  assert.equal(cfg.default.poweredByHeader, false);
});

test('browser code never reads server secrets or imports server-only modules', async () => {
  const files = [];
  const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p); } };
  await walk('src');
  const offenders = [];
  for (const f of files) {
    const t = await readFile(f, 'utf8');
    if (!/^\s*['"]use client['"]/.test(t)) continue;
    if (/process\.env\.(?!NEXT_PUBLIC_|NODE_ENV)/.test(t)) offenders.push(`${f}: reads a server env var`);
    if (/from '@\/lib\/(database|document-storage|login-rate-limit|auth|authorization)'/.test(t)) offenders.push(`${f}: imports a server module`);
    if (/from '@\/modules\/[^']+\/(?![^']*(options|workflow|rules|types))[^']+'/.test(t) && /from '@\/modules\/[^']+\.(service|repository|controller)'|from '@\/modules\/documents\/documents'/.test(t)) offenders.push(`${f}: imports server module code`);
  }
  assert.deepEqual(offenders, []);
});
