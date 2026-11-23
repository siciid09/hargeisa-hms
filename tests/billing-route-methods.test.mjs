// Every HTTP method the billing controller handles must be exported by the billing route, or the
// request ends in 405. The deposit setting is saved with PUT (it was never saveable before 2026-11-23).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('billing routes export every method the controller handles', async () => {
  const controller = await readFile('src/modules/billing/billing.controller.ts', 'utf8');
  const handled = new Set([...controller.matchAll(/method === '([A-Z]+)'/g)].map((m) => m[1]));
  const route = await readFile('src/app/api/v1/billing/[...path]/route.ts', 'utf8');
  const exported = new Set([...route.matchAll(/export const ([A-Z]+) =/g)].map((m) => m[1]));
  for (const method of handled) assert.ok(exported.has(method), `billing/[...path] route does not export ${method}`);
  assert.ok(handled.has('PUT') && exported.has('PUT'), 'deposit setting is saved with PUT');
});
