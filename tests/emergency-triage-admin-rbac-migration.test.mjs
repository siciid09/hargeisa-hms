import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync('database/migrations/20261001_emergency_triage_admin_rbac.sql', 'utf8');
const permissions = readFileSync('src/lib/permission-codes.ts', 'utf8');
const emergencyController = readFileSync('src/modules/emergency-events/emergency-event.controller.ts', 'utf8');
const triageController = readFileSync('src/modules/triage-assessments/triage-assessment.controller.ts', 'utf8');

const codes = [
  'emergency_events.read',
  'emergency_events.create',
  'emergency_events.update',
  'emergency_events.delete',
  'triage_assessments.read',
  'triage_assessments.create',
  'triage_assessments.update',
  'triage_assessments.delete',
];

test('canonical permission constants and Emergency/Triage controllers use the existing permission families', () => {
  for (const code of codes) assert.ok(permissions.includes(`'${code}'`), `missing canonical source code ${code}`);
  assert.match(emergencyController, /requirePermission\(req, PERMISSIONS\.EMERGENCY_EVENTS\.READ\)/);
  assert.match(emergencyController, /requirePermission\(req, PERMISSIONS\.EMERGENCY_EVENTS\.CREATE\)/);
  assert.match(emergencyController, /requirePermission\(req, PERMISSIONS\.EMERGENCY_EVENTS\.UPDATE\)/);
  assert.match(triageController, /PERMISSIONS\.TRIAGE\.READ/);
  assert.match(triageController, /PERMISSIONS\.TRIAGE\.CREATE/);
  assert.match(triageController, /PERMISSIONS\.TRIAGE\.UPDATE/);
});

test('migration resolves canonical permission codes and every existing active Administrator role without hardcoded IDs or tenant scope', () => {
  assert.match(migration, /r\.code\s*=\s*'admin'/);
  assert.match(migration, /r\.name\s*=\s*'Administrator'/);
  assert.match(migration, /r\.active\s*=\s*true/);
  assert.match(migration, /p\.code\s+IN\s*\([\s\S]*'triage_assessments\.delete'/);
  assert.doesNotMatch(migration, /organization_id\s*=|target_org|user_id\s*=/i);
  assert.doesNotMatch(migration, /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  for (const code of codes) assert.ok(migration.includes(`'${code}'`), `migration missing ${code}`);
});

test('migration is additive and idempotent and guards unrelated grants and user-role assignments', () => {
  assert.match(migration, /LOCK TABLE hms\.role_permissions IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(migration, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.match(migration, /emergency_triage_role_permissions_before/);
  assert.match(migration, /role-permission delta exceeded the reviewed Administrator grants/);
  assert.match(migration, /emergency_triage_user_roles_before/);
  assert.match(migration, /user-role assignments changed/);
  assert.match(migration, /RAISE EXCEPTION/);
  assert.doesNotMatch(migration, /DELETE\s+FROM|TRUNCATE\s+|DROP\s+TABLE\s+hms\./i);
});

