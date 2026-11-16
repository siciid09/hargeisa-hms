import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Ambulance API handlers retain permission, authentication, facility scoping and idempotency enforcement', async () => {
  const controller = await readFile(new URL('../src/modules/ambulance/ambulance.controller.ts', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/ambulance/ambulance.service.ts', import.meta.url), 'utf8');
  const handoversRoute = await readFile(new URL('../src/app/api/v1/ambulance-transports/[tripId]/handovers/route.ts', import.meta.url), 'utf8');
  const acknowledgeRoute = await readFile(new URL('../src/app/api/v1/ambulance-transports/[tripId]/handovers/[handoverId]/acknowledge/route.ts', import.meta.url), 'utf8');
  assert.match(controller, /getAuthContext\(req\)/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.AMBULANCE\.READ, \{ facilityId \}\)/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.AMBULANCE\.CREATE, \{ facilityId \}\)/);
  assert.match(controller, /PERMISSIONS\.AMBULANCE\.UPDATE/);
  assert.match(controller, /ambulanceHandoversHandler/);
  assert.match(controller, /ambulanceHandoverAcknowledgeHandler/);
  assert.match(controller, /idempotencyKey\(req\)/);
  assert.match(service, /f\.organization_id=\$1::uuid AND a\.facility_id=\$2::uuid/);
  assert.match(service, /f\.organization_id=\$1::uuid AND r\.facility_id=\$2::uuid/);
  assert.match(service, /function resolveActor\(client: PoolClient, scope: Scope\)/);
  assert.match(service, /SELECT c\.passed FROM hms\.ambulance_checks/);
  assert.match(handoversRoute, /export async function GET/);
  assert.match(handoversRoute, /export async function POST/);
  assert.match(acknowledgeRoute, /export async function POST/);
});

test('Ambulance lists and client mutations use real pagination and stable retry keys', async () => {
  const service = await readFile(new URL('../src/modules/ambulance/ambulance.service.ts', import.meta.url), 'utf8');
  const client = await readFile(new URL('../src/components/modules/transport/transport-api.ts', import.meta.url), 'utf8');
  const workspace = await readFile(new URL('../src/components/modules/transport/transport-workspace.tsx', import.meta.url), 'utf8');
  assert.match(service, /LIMIT \$[0-9]+ OFFSET \$[0-9]+/);
  assert.match(client, /limit: 100, offset/);
  assert.match(client, /window\.sessionStorage\.getItem\(storageKey\)/);
  assert.match(client, /window\.sessionStorage\.setItem\(storageKey, key\)/);
  assert.match(workspace, /function Pager/);
  assert.match(workspace, /onOffset=\{\(offset\)=>setOffsets/);
  assert.doesNotMatch(workspace, /capped at 100/);
});

test('Trip departure requires a passing latest vehicle check and completion uses the latest handover', async () => {
  const service = await readFile(new URL('../src/modules/ambulance/ambulance.service.ts', import.meta.url), 'utf8');
  assert.match(service, /latest ambulance check failed[\s\S]*?before starting this trip/);
  assert.match(service, /ORDER BY c\.check_datetime DESC,c\.id DESC LIMIT 1/);
  assert.match(service, /latest receiving staff handover must be acknowledged/);
  assert.match(service, /AMBULANCE_QUALIFIED_ESCORT_ROLES/);
});
