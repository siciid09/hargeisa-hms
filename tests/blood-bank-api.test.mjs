import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = async (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Blood API handlers retain permission, tenant, actor and idempotency guards', async () => {
  const controller = await source('src/modules/blood-workflow/blood-workflow.controller.ts');
  const service = await source('src/modules/blood-workflow/blood-workflow.service.ts');
  assert.match(controller, /requirePermission\(req, permission as never, \{ facilityId \}\)/);
  assert.match(controller, /requireAllPermissions\(req, permissions as never\[\], \{ facilityId \}\)/);
  assert.match(controller, /facilityId must belong to the authenticated organization/);
  assert.match(controller, /Idempotency-Key header is required/);
  assert.match(controller, /authorizeAll\(req, \[PERMISSIONS\.BLOOD_UNITS\.RESERVE, PERMISSIONS\.BLOOD_RESERVATIONS\.CREATE\]/);
  assert.match(controller, /authorizeAll\(req, \[PERMISSIONS\.BLOOD_ISSUES\.EMERGENCY, PERMISSIONS\.BLOOD_ISSUES\.CREATE\]/);
  assert.match(service, /WHERE u\.auth_user_id=\$1 AND u\.status='active'/);
  assert.match(service, /JOIN hms\.staff s ON s\.user_id=u\.id AND s\.organization_id=\$2::uuid/);
  assert.match(service, /beginAction/);
  assert.match(service, /request_hash/);
  assert.match(service, /writeAuditEvent\(client/);
  assert.doesNotMatch(service, /body\.(?:actorId|actorUserId|actorStaffId|organizationId)\b/);
});

test('legacy Blood item routes expose reads, and donor PATCH is restricted to the safe workflow adapter', async () => {
  const expected = [
    ['blood-donors', '[bloodDonorId]', ['GET', 'PATCH']],
    ['blood-donations', '[bloodDonationId]', ['GET']],
    ['blood-units', '[bloodUnitId]', ['GET']],
    ['blood-requests', '[bloodRequestId]', ['GET']],
    ['blood-crossmatches', '[bloodCrossmatchId]', ['GET']],
    ['blood-issues', '[bloodIssueId]', ['GET']],
  ];
  for (const [moduleName, idSegment, allowedMethods] of expected) {
    const route = await source(`src/app/api/v1/${moduleName}/${idSegment}/route.ts`);
    const methods = [...route.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PATCH|PUT|DELETE)\b/g)].map((match) => match[1]);
    assert.deepEqual(methods.sort(), [...allowedMethods].sort(), moduleName);
    assert.doesNotMatch(route, /export\s+(?:async\s+)?function\s+(?:PUT|DELETE)\b/);
  }
  const legacyDonor = await source('src/app/api/v1/blood-donors/[bloodDonorId]/route.ts');
  assert.match(legacyDonor, /legacyBloodWorkflowHandler\(req, 'donors', bloodDonorId\)/);
  const workflow = await source('src/modules/blood-workflow/blood-workflow.controller.ts');
  assert.match(workflow, /method === 'PATCH' && p\[0\] === 'donors' && p\.length === 2/);
  assert.match(workflow, /method === 'PATCH' && parts\[0\] === 'donors' && parts\.length === 2/);
});

test('legacy issue collection does not expose a generic issue creation operation', async () => {
  const route = await source('src/app/api/v1/blood-issues/route.ts');
  assert.match(route, /export function GET/);
  assert.doesNotMatch(route, /export function POST/);
});

test('canonical Blood workflow route exposes PATCH only for its controller-validated profile update action', async () => {
  const route = await source('src/app/api/v1/blood-workflow/[...path]/route.ts');
  assert.match(route, /export async function PATCH\(/);
  const controller = await source('src/modules/blood-workflow/blood-workflow.controller.ts');
  assert.match(controller, /method === 'PATCH' && p\[0\] === 'donors' && p\.length === 2/);
  assert.match(controller, /method === 'PATCH' && parts\[0\] === 'donors' && parts\.length === 2/);
  assert.doesNotMatch(controller, /method === 'PATCH' && p\[0\] === '(?:units|requests|issues|crossmatches|transfusions)'/);
});

test('UI has permission-aware donor updates and visible transfusion monitoring/history lists', async () => {
  const ui = await source('src/components/modules/blood-bank-workspace.tsx');
  assert.match(ui, /donorUpdate: \{ title: 'Update donor profile'/);
  assert.match(ui, /operationKind === 'donorUpdate' \? 'PATCH' : 'POST'/);
  assert.match(ui, /blood_donors\.update/);
  assert.match(ui, /label: 'Monitoring'/);
  assert.match(ui, /label: 'Bedside checks'/);
  assert.match(ui, /transfusion-observations/);
  assert.match(ui, /transfusion-verifications/);
});
