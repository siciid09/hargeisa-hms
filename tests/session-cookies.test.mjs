// lib/session-cookies.ts (2026-11-29): the session token is read from the httpOnly cookie when the
// Authorization header holds the placeholder, also for routes that pass on a plain `new Request(…)`
// (no parsed `cookies`): vital signs, care plans, conditions, clinical notes, lab result items.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { readBearerToken, readRefreshToken, withoutTokens, TOKEN_IN_COOKIE } = await import('../src/lib/session-cookies.ts');

const plain = (headers) => new Request('http://localhost/api/v1/x', { headers });

test('a real Bearer token is used as it is', () => {
  assert.equal(readBearerToken(plain({ authorization: 'Bearer abc.def.ghi' })), 'abc.def.ghi');
});

test('the placeholder reads the cookie from the Cookie header of a plain Request', () => {
  const req = plain({ authorization: `Bearer ${TOKEN_IN_COOKIE}`, cookie: 'other=1; hms-at=tok%2E1; hms-rt=ref' });
  assert.equal(readBearerToken(req), 'tok.1');
  assert.equal(readRefreshToken(req, TOKEN_IN_COOKIE), 'ref');
});

test('the placeholder uses parsed cookies when the request has them', () => {
  const req = { headers: new Headers({ authorization: `Bearer ${TOKEN_IN_COOKIE}` }), cookies: { get: (n) => (n === 'hms-at' ? { value: 'parsed' } : undefined) } };
  assert.equal(readBearerToken(req), 'parsed');
});

test('no header, or the placeholder without a cookie, gives no token', () => {
  assert.equal(readBearerToken(plain({})), null);
  assert.equal(readBearerToken(plain({ authorization: `Bearer ${TOKEN_IN_COOKIE}` })), null);
  assert.equal(readRefreshToken(plain({}), TOKEN_IN_COOKIE), null);
  assert.equal(readRefreshToken(plain({}), 'real-refresh'), 'real-refresh');
});

test('the browser copy of a session never holds the tokens', () => {
  const shown = withoutTokens({ accessToken: 'a', refreshToken: 'r', expiresIn: 3600, userId: 'u' });
  assert.deepEqual(shown, { accessToken: TOKEN_IN_COOKIE, refreshToken: TOKEN_IN_COOKIE, expiresIn: 3600, userId: 'u' });
});
