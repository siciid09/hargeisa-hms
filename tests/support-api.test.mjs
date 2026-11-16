import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const routeRoot = new URL('../src/app/api/v1/support/', import.meta.url);

test('Support API exposes list/create, detail/history, and explicit lifecycle commands', async () => {
  const collection = await readFile(new URL('tickets/route.ts', routeRoot), 'utf8');
  assert.match(collection, /export function GET/);
  assert.match(collection, /export function POST/);
  const detail = await readFile(new URL('tickets/[ticketId]/route.ts', routeRoot), 'utf8');
  assert.match(detail, /export function GET/);
  const history = await readFile(new URL('tickets/[ticketId]/history/route.ts', routeRoot), 'utf8');
  assert.match(history, /export function GET/);
  for (const action of ['triage','assign','reassign','start','wait','resume','resolve','close','cancel']) {
    const route = await readFile(new URL('tickets/[ticketId]/actions/' + action + '/route.ts', routeRoot), 'utf8');
    assert.match(route, /export function POST/);
    assert.ok(route.includes(action), action + ' route binds its own action');
  }
  assert.doesNotMatch(collection + detail, /export function PATCH/);
});

test('Support controller takes actor from authenticated context and idempotency from request header', async () => {
  const controller = await readFile(new URL('../src/modules/support/support.controller.ts', import.meta.url), 'utf8');
  assert.match(controller, /getAuthContext\(request\)/);
  assert.match(controller, /headers\.get\('Idempotency-Key'\)/);
  assert.doesNotMatch(controller, /request\.json\(\).*actorUserId/s);
});

test('Support denial diagnostics are development-only and contain aggregate counts instead of identifiers', async () => {
  const service = await readFile(new URL('../src/modules/support/support.service.ts', import.meta.url), 'utf8');
  assert.match(service, /process\.env\.NODE_ENV !== 'development'\) return/);
  assert.match(service, /eligibleRoleAssignmentCount/);
  assert.match(service, /permissionAssignmentCount/);
  assert.match(service, /scopeMatchingAssignmentCount/);
  assert.match(service, /if \(!allAccess\) await logPermissionDiagnostic/);
  assert.doesNotMatch(service, /console\.warn\([^;]*auth\.userId/s);
  assert.doesNotMatch(service, /console\.warn\([^;]*auth\.organizationId/s);
  assert.doesNotMatch(service, /console\.warn\([^;]*scope\.facilityId/s);
  assert.doesNotMatch(service, /console\.warn\([^;]*scope\.departmentId/s);
});
