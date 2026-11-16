import test from 'node:test';
import assert from 'node:assert/strict';

const configuredBaseUrl = process.env.HMS_RADIOLOGY_API_BASE_URL ?? 'http://127.0.0.1:3000';
const baseUrl = new URL(configuredBaseUrl);
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

if (baseUrl.protocol !== 'http:' || !loopbackHosts.has(baseUrl.hostname)) {
  throw new Error('Radiology route-registration smoke test accepts local loopback HTTP only.');
}

test('running local app registers Imaging order scheduling before authorization', async () => {
  const response = await fetch(new URL(
    '/api/v1/imaging-orders/00000000-0000-4000-8000-000000000001/schedule',
    baseUrl
  ), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scheduledAt: '2040-01-01T00:00:00.000Z' }),
    signal: AbortSignal.timeout(10_000),
  });

  assert.equal(response.status, 401, 'a registered route rejects this unauthenticated request before database work');
  assert.match(response.headers.get('content-type') ?? '', /application\/json/i);
  const payload = await response.json();
  assert.equal(payload.success, false);
  assert.equal(payload.error?.code, 'UnauthorizedError');
});
