import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync('database/migrations/20261011_laboratory_service_request_admin_rbac.sql', 'utf8');
const permissionCodes = readFileSync('src/lib/permission-codes.ts', 'utf8');
const serviceRequestController = readFileSync('src/modules/service-requests/service-request.controller.ts', 'utf8');
const labOrderController = readFileSync('src/modules/lab-orders/lab-order.controller.ts', 'utf8');
const serviceRequestRoute = readFileSync('src/app/api/v1/service-requests/route.ts', 'utf8');
const labOrderRoute = readFileSync('src/app/api/v1/lab-orders/route.ts', 'utf8');
const laboratoryOrders = readFileSync('src/components/modules/laboratory/laboratory-orders.tsx', 'utf8');

test('Laboratory order creation uses the canonical, separately authorized service-request workflow', () => {
  const serviceRequestCreateHandler = serviceRequestController
    .split('export async function createServiceRequestHandler')[1]
    .split('export async function searchServiceRequestsHandler')[0];
  const serviceRequestReadHandler = serviceRequestController
    .split('export async function searchServiceRequestsHandler')[1]
    .split('export async function getServiceRequestHandler')[0];
  const labOrderCreateHandler = labOrderController
    .split('export async function createLabOrderHandler')[1]
    .split('export async function searchLabOrdersHandler')[0];

  assert.match(permissionCodes, /READ:\s*'service_requests\.read'/);
  assert.match(permissionCodes, /CREATE:\s*'service_requests\.create'/);
  assert.match(serviceRequestCreateHandler, /requirePermission\([\s\S]*SERVICE_REQUEST_PERMISSIONS\.CREATE/);
  assert.match(serviceRequestReadHandler, /requirePermission\([\s\S]*SERVICE_REQUEST_PERMISSIONS\.READ/);
  assert.match(labOrderCreateHandler, /requirePermission\(\s*req,\s*PERMISSIONS\.LAB_ORDERS\.CREATE\s*\)/);
  assert.match(serviceRequestRoute, /GET[\s\S]*searchServiceRequestsHandler[\s\S]*POST[\s\S]*createServiceRequestHandler/);
  assert.match(labOrderRoute, /POST[\s\S]*createLabOrderHandler/);
  assert.match(laboratoryOrders, /requestType:\s*'laboratory'/);
  assert.match(laboratoryOrders, /serviceRequestId,\s*patientId:\s*patient\.id/);
  assert.match(laboratoryOrders, /service_requests\.read/);
  assert.match(laboratoryOrders, /service_requests\.create/);
});

test('Administrator grant is scoped to the named organization and only the existing service-request permissions', () => {
  const grantStatement = migration.match(/INSERT INTO hms\.role_permissions \(role_id, permission_id\)[\s\S]*?ON CONFLICT \(role_id, permission_id\) DO NOTHING;/)?.[0];
  assert.ok(grantStatement, 'missing additive role-permission grant statement');
  assert.match(migration, /o\.name\s*=\s*'Hargeisa Group Hospital'/);
  assert.match(migration, /r\.code\s*=\s*'admin'/);
  assert.match(migration, /r\.name\s*=\s*'Administrator'/);
  assert.match(migration, /r\.active\s*=\s*true/);
  assert.match(migration, /r\.is_system_role\s*=\s*false/);
  assert.match(migration, /p\.module\s*=\s*'service_requests'/);
  assert.match(migration, /'service_requests\.read'[\s\S]*'service_requests\.create'/);
  assert.doesNotMatch(grantStatement, /lab_orders\.submit|specimens\.(process|reject)|lab_results\.(verify|correct|critical_notify)/);
  assert.match(migration, /facilities\.read'[\s\S]*patients\.read'[\s\S]*lab_test_catalog\.read'[\s\S]*lab_orders\.create/);
  assert.doesNotMatch(migration, /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  assert.doesNotMatch(migration, /user_id\s*=|INSERT\s+INTO\s+hms\.user_roles/i);
});

test('migration preserves other authorization state and fails closed on missing prerequisite grants', () => {
  const grantStatement = migration.match(/INSERT INTO hms\.role_permissions \(role_id, permission_id\)[\s\S]*?ON CONFLICT \(role_id, permission_id\) DO NOTHING;/)?.[0];
  const existingLaboratoryCodes = [
    'lab_orders.submit',
    'specimens.process',
    'specimens.reject',
    'lab_results.verify',
    'lab_results.correct',
    'lab_results.critical_notify',
  ];

  assert.ok(grantStatement, 'missing additive role-permission grant statement');
  assert.match(migration, /LOCK TABLE hms\.role_permissions IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(migration, /LOCK TABLE hms\.user_roles IN SHARE MODE/);
  assert.match(migration, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.match(migration, /Laboratory service-request RBAC stopped: Administrator is missing a pre-existing/);
  assert.match(migration, /role-permission delta exceeded the two reviewed Administrator grants/);
  assert.match(migration, /user-role assignments changed/);
  assert.match(migration, /CREATE TEMP TABLE laboratory_service_request_admin_permissions_before\s+ON COMMIT DROP AS\s+SELECT rp\.role_id, p\.code AS permission_code\s+FROM hms\.role_permissions rp\s+JOIN hms\.permissions p ON p\.id = rp\.permission_id;/);
  assert.match(migration, /expected_codes CONSTANT text\[\] := ARRAY\[\s*'service_requests\.read',\s*'service_requests\.create'/);
  assert.match(migration, /laboratory_service_request_admin_permissions_before[\s\S]*UNION[\s\S]*FROM unnest\(expected_codes\)/);
  assert.doesNotMatch(migration, /Administrator has a separately restricted Laboratory workflow permission/);
  for (const code of existingLaboratoryCodes) {
    assert.ok(!grantStatement.includes(code), `migration must preserve existing ${code} without adding it`);
  }
  assert.doesNotMatch(migration, /DELETE\s+FROM|TRUNCATE\s+|DROP\s+TABLE\s+hms\./i);
});
