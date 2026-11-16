import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const version = '20261008_administrator_clinical_workflow_rbac';
const migration = readFileSync(`database/migrations/${version}.sql`, 'utf8');
const policyManifest = JSON.parse(readFileSync('database/migration-out-of-order-policy.json', 'utf8'));
const requestedPermissions = [
  'encounters.read',
  'clinical_notes.read',
  'medication_requests.create',
];

test('clinical workflow migration grants only the reviewed existing permissions to Hargeisa Administrator', () => {
  assert.match(migration, /o\.name\s*=\s*'Hargeisa Group Hospital'/);
  assert.match(migration, /r\.code\s*=\s*'admin'/);
  assert.match(migration, /r\.name\s*=\s*'Administrator'/);
  assert.match(migration, /r\.active\s*=\s*true/);
  assert.match(migration, /r\.is_system_role\s*=\s*false/);
  assert.match(migration, /ON CONFLICT\s*\(role_id, permission_id\) DO NOTHING/i);
  assert.match(migration, /permission records/);
  assert.match(migration, /role-permission changes exceeded the three reviewed Administrator grants/);
  assert.match(migration, /user-role assignments changed/);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+hms\.permissions/i);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+hms\.user_roles/i);
  assert.doesNotMatch(migration, /DELETE\s+FROM|TRUNCATE\s+|DROP\s+TABLE\s+hms\./i);
  assert.doesNotMatch(migration, /lab_orders\.|lab_results\.|specimens\.|medication_administrations\.|medication_dispenses\.|encounters\.create|medication_requests\.update/i);
  for (const code of requestedPermissions) assert.ok(migration.includes(`'${code}'`), `migration missing ${code}`);
  const mentionedCodes = [...migration.matchAll(/'([a-z][a-z0-9_]+\.(?:read|create|update|delete))'/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(mentionedCodes)].sort(), [...requestedPermissions].sort());
});

test('targeted execution policy pins only this migration to the development project and required RBAC schema', () => {
  const policies = policyManifest.policies.filter((item) => item.version === version);
  assert.equal(policies.length, 1);
  const [policy] = policies;
  const checksum = createHash('sha256').update(migration).digest('hex');
  assert.equal(policy.filename, `${version}.sql`);
  assert.equal(policy.sha256, checksum);
  assert.equal(policy.allowOutOfOrder, true);
  assert.deepEqual(policy.dependsOn, []);
  assert.deepEqual(policy.targetProjectRefs, ['urcwaqwiqsoiomqovxrf']);
  assert.deepEqual(policy.requiredUniqueIndexes, [
    { schema: 'hms', table: 'permissions', columns: ['code'] },
    { schema: 'hms', table: 'role_permissions', columns: ['role_id', 'permission_id'] },
  ]);
  assert.deepEqual(policy.schemaPreconditions.map(({ schema, table }) => `${schema}.${table}`).sort(), [
    'hms.organizations', 'hms.permissions', 'hms.role_permissions', 'hms.roles', 'hms.user_roles',
  ]);
});
