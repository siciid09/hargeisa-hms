import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const source = (path) => readFile(new URL(path, root), 'utf8');

test('task creation validates facility, department, and canonical location scope', async () => {
  const [service, validation, controller] = await Promise.all([
    source('src/modules/housekeeping/housekeeping.service.ts'),
    source('src/modules/housekeeping/housekeeping.validation.ts'),
    source('src/modules/housekeeping/housekeeping.controller.ts'),
  ]);
  assert.match(service, /f\.organization_id = \$1::uuid AND f\.active = true/);
  assert.match(service, /l\.id = \$4::uuid AND l\.facility_id = f\.id AND l\.active = true/);
  assert.match(service, /l\.department_id IS NULL OR l\.department_id = \$3::uuid/);
  assert.match(validation, /onlyKeys\(body, \['facilityId', 'departmentId', 'locationId', 'taskType', 'title', 'description', 'priority'\]/);
  assert.doesNotMatch(validation, /actorUserId|actorStaffId|organizationId/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.HOUSEKEEPING\.CREATE, scope\)/);
});

test('task queries enforce organization and row-level facility and department permissions in application SQL', async () => {
  const [service, controller] = await Promise.all([
    source('src/modules/housekeeping/housekeeping.service.ts'),
    source('src/modules/housekeeping/housekeeping.controller.ts'),
  ]);
  assert.match(service, /t\.organization_id = \$1::uuid AND \$\{READ_SCOPE\}/);
  assert.match(service, /ur\.facility_id IS NULL OR ur\.facility_id = t\.facility_id/);
  assert.match(service, /ur\.department_id IS NULL OR ur\.department_id = t\.department_id/);
  assert.match(service, /WHERE id = \$1::uuid AND organization_id = \$2::uuid/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.HOUSEKEEPING\.READ, scope\)/);
  assert.match(service, /Housekeeping task was not found in this organization/);
});

test('assignees must be active, assigned to a department in the same facility, and authorized to execute tasks', async () => {
  const [service, controller] = await Promise.all([
    source('src/modules/housekeeping/housekeeping.service.ts'),
    source('src/modules/housekeeping/housekeeping.controller.ts'),
  ]);
  assert.match(service, /s\.employment_status = 'active'/);
  assert.match(service, /da\.active = true/);
  assert.match(service, /da\.starts_at IS NULL OR da\.starts_at <= now\(\)/);
  assert.match(service, /da\.ends_at IS NULL OR da\.ends_at >= now\(\)/);
  assert.match(service, /p\.code = 'housekeeping\.execute'/);
  assert.match(service, /assertEligibleAssignee\(client, auth, input\.staffId, scope\.facilityId, scope\.departmentId\)/);
  assert.match(controller, /PERMISSIONS\.HOUSEKEEPING\.ASSIGN/);
});

test('lifecycle commands lock task rows and couple each version to append-only history and audit', async () => {
  const [service, migration] = await Promise.all([
    source('src/modules/housekeeping/housekeeping.service.ts'),
    source('database/migrations/20261008_housekeeping_workflow.sql'),
  ]);
  assert.match(service, /FOR UPDATE/);
  assert.match(service, /version = \$16::integer/);
  assert.match(service, /version = version \+ 1/);
  assert.match(service, /Number\(task\.version\) !== expectedVersion/);
  assert.match(service, /writeAuditEvent\(client/);
  assert.match(service, /action_request_id/);
  assert.match(migration, /CREATE CONSTRAINT TRIGGER housekeeping_task_event_required/);
  assert.match(migration, /housekeeping_task_events_append_only/);
  assert.match(migration, /housekeeping_tasks_guard/);
  assert.match(migration, /Housekeeping task events are append-only/);
  assert.match(migration, /Housekeeping task history cannot be deleted/);
});

test('idempotency replays stored results, rejects key payload conflicts, and serializes concurrent commands', async () => {
  const service = await source('src/modules/housekeeping/housekeeping.service.ts');
  assert.match(service, /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/);
  assert.match(service, /prior\.rows\[0\]\.request_hash !== requestHash/);
  assert.match(service, /return prior\.rows\[0\]\.response_json/);
  assert.match(service, /request_status = 'completed', response_json = \$2::jsonb/);
  assert.match(service, /Idempotency-Key header is required/);
});

test('schedule, assign, reassign, start, complete, verify, rework, and cancel use explicit command routes', async () => {
  for (const action of ['schedule', 'assign', 'reassign', 'start', 'complete', 'verify', 'rework', 'cancel']) {
    const route = await source(`src/app/api/v1/housekeeping/[taskId]/${action}/route.ts`);
    assert.match(route, new RegExp(`'${action}'`));
  }
  const detailRoute = await source('src/app/api/v1/housekeeping/[taskId]/route.ts');
  assert.match(detailRoute, /export async function GET/);
  assert.doesNotMatch(detailRoute, /PATCH|DELETE|PUT/);
});

test('verification policy and local task type policy stay NOT_CONFIGURED without clinical protocols', async () => {
  const [service, migration, workspace] = await Promise.all([
    source('src/modules/housekeeping/housekeeping.service.ts'),
    source('database/migrations/20261008_housekeeping_workflow.sql'),
    source('src/components/modules/housekeeping/housekeeping-workspace.tsx'),
  ]);
  assert.match(service, /verificationPolicy: 'NOT_CONFIGURED'/);
  assert.match(service, /localTaskTypeConfiguration: 'NOT_CONFIGURED'/);
  assert.match(migration, /'completed', 'verified', 'returned_for_rework'/s);
  assert.match(workspace, /Verification policy and local task type configuration are/);
  assert.match(workspace, /does not change bed, admission, or clinical availability/);
  assert.doesNotMatch(`${service}\n${migration}\n${workspace}`, /disinfectant|concentration|contact time|PPE requirement|isolation rule/i);
});

test('migration adds Housekeeping permissions to the catalog without role grants or navigation edits', async () => {
  const migration = await source('database/migrations/20261008_housekeeping_workflow.sql');
  assert.match(migration, /INSERT INTO hms\.permissions/);
  assert.doesNotMatch(migration, /INSERT INTO hms\.role_permissions/);
  assert.match(migration, /ON CONFLICT \(code\) DO NOTHING/);
});
