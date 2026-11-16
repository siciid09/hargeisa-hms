import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = async (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Medical Gas API keeps authentication, facility permission checks, and server-derived actor attribution', async () => {
  const route = await source('src/app/api/v1/medical-gas/[...segments]/route.ts');
  const controller = await source('src/modules/medical-gas/medical-gas.controller.ts');
  const service = await source('src/modules/medical-gas/medical-gas.service.ts');

  assert.match(route, /export async function GET\(/);
  assert.match(route, /export async function POST\(/);
  assert.match(route, /export async function PATCH\(/);
  assert.match(controller, /getAuthContext\(req\)/);
  assert.match(controller, /requirePermission\(req, permission, \{ facilityId: selectedFacility \}\)/);
  assert.match(controller, /facilityForResource\(context\.organizationId, kind, pathId\(id\)\)/);
  assert.match(controller, /PERMISSIONS\.MEDICAL_GAS\.READ/);
  assert.match(controller, /PERMISSIONS\.MEDICAL_GAS\.CONFIGURE/);
  assert.match(controller, /PERMISSIONS\.MEDICAL_GAS\.RECORD/);
  assert.match(service, /u\.auth_user_id=\$1::uuid AND u\.status='active'/);
  assert.match(service, /s\.organization_id=\$2::uuid/);
  assert.match(service, /writeAuditEvent\(client/);
  assert.match(service, /beginAction/);
  assert.match(service, /request_hash/);
  assert.doesNotMatch(service, /body\.(?:actorId|actorUserId|actorStaffId|organizationId)\b/);
});

test('Medical Gas does not expose generic status PATCH and only draft inspection updates use PATCH', async () => {
  const controller = await source('src/modules/medical-gas/medical-gas.controller.ts');
  const service = await source('src/modules/medical-gas/medical-gas.service.ts');
  const migration = await source('database/migrations/20261004_medical_gas_workflow.sql');

  assert.match(controller, /segments\[0\] !== 'inspections'/);
  assert.match(controller, /updateInspectionDraft\(auth, scopedFacility, id, key\(req\)/);
  assert.match(service, /current\.status !== 'draft'/);
  assert.match(migration, /IF OLD\.status='finalized'/);
  assert.match(migration, /gas_cylinder_movements_immutable/);
  assert.doesNotMatch(controller, /segments\[0\] === 'systems'.*method === 'PATCH'/s);
});

test('Medical Gas UI reuses the logical request key until a mutation succeeds', async () => {
  const ui = await source('src/components/modules/medical-gas/medical-gas-workspace.tsx');

  assert.match(ui, /idempotencyKeysRef = useRef\(new Map<string, string>\(\)\)/);
  assert.match(ui, /idempotencyKeysRef\.current\.get\(requestSignature\)/);
  assert.match(ui, /idempotencyKeysRef\.current\.set\(requestSignature, idempotencyKey\)/);
  assert.match(ui, /idempotencyKeysRef\.current\.delete\(requestSignature\)/);
  assert.match(ui, /'Idempotency-Key': idempotencyKey/);
});

test('legacy cylinder reads still select the migrated status and preserved cylinder/movement columns', async () => {
  const cylinderRepository = await source('src/modules/gas-cylinders/gas-cylinder.repository.ts');
  const movementRepository = await source('src/modules/gas-cylinder-movements/gas-cylinder-movement.repository.ts');
  const migration = await source('database/migrations/20261004_medical_gas_workflow.sql');
  const baseline = await source('tests/artifacts/hms-reference-2026-10-01-schema.sql');
  const cylinderController = await source('src/modules/gas-cylinders/gas-cylinder.controller.ts');
  const movementController = await source('src/modules/gas-cylinder-movements/gas-cylinder-movement.controller.ts');

  assert.match(migration, /RENAME COLUMN status TO legacy_status/);
  assert.match(migration, /ADD COLUMN status text NOT NULL DEFAULT 'unverified'/);
  assert.match(baseline, /CREATE TABLE hms\.gas_cylinders \([\s\S]+?metadata jsonb/);
  assert.match(cylinderRepository, /SELECT\s+gc\.\*/);
  assert.match(cylinderRepository, /gc\.status = \$\$\{index\}/);
  assert.match(movementRepository, /SELECT\s+gcm\.\*/);
  assert.match(movementRepository, /FROM hms\.gas_cylinder_movements gcm[\s\S]+WHERE \$\{whereClause\}/);
  assert.match(cylinderController, /medical-gas\/cylinders with Idempotency-Key/);
  assert.match(movementController, /append-only/);
});
