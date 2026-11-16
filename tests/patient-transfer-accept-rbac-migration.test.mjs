import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const version = '20261015_hargeisa_administrator_patient_transfer_accept_rbac';

test('Accept RBAC migration is development-targeted and additive for Hargeisa Administrator only', async () => {
  const sqlBytes = await readFile(new URL(`../database/migrations/${version}.sql`, import.meta.url));
  const sql = sqlBytes.toString('utf8');
  const manifest = JSON.parse(await readFile(new URL('../database/migration-out-of-order-policy.json', import.meta.url), 'utf8'));
  const matches = manifest.policies.filter((entry) => entry.version === version);
  assert.equal(matches.length, 1);
  const [policy] = matches;

  assert.equal(policy.filename, `${version}.sql`);
  assert.equal(policy.sha256, createHash('sha256').update(sqlBytes).digest('hex'));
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

  assert.match(sql, /BEGIN;[\s\S]*COMMIT;/);
  assert.match(sql, /LOCK TABLE hms\.role_permissions IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(sql, /'Hargeisa Group Hospital'/);
  assert.match(sql, /r\.code\s*=\s*'admin'/);
  assert.match(sql, /r\.name\s*=\s*'Administrator'/);
  assert.match(sql, /r\.active\s*=\s*true/);
  assert.match(sql, /r\.is_system_role\s*=\s*false/);
  assert.match(sql, /ON CONFLICT\s*\(role_id, permission_id\) DO NOTHING/i);
  assert.match(sql, /user-role assignments changed/);
  assert.match(sql, /role-permission changes exceeded the one reviewed Administrator grant/);
  assert.match(sql, /patient_transfers\.accept/);
  assert.doesNotMatch(sql, /INSERT\s+INTO\s+hms\.user_roles/i);
  assert.doesNotMatch(sql, /DELETE\s+FROM\s+hms\.(?:role_permissions|user_roles)|TRUNCATE\s+hms\./i);
  assert.doesNotMatch(sql, /medication_requests|patient_transfers\.(?:create|update|delete)/i);
});
