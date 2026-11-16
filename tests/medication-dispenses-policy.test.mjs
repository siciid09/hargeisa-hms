import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isMedicationRequestEligibleForDispense } from '../src/modules/medication-dispenses/medication-dispense.rules.ts';

test('only active order medication requests are eligible in shared dispense policy', () => {
  assert.equal(isMedicationRequestEligibleForDispense({ status: 'active', intent: 'order' }), true);
  for (const intent of ['plan', 'proposal']) {
    assert.equal(isMedicationRequestEligibleForDispense({ status: 'active', intent }), false);
  }
  for (const status of ['on-hold', 'completed', 'cancelled', 'stopped']) {
    assert.equal(isMedicationRequestEligibleForDispense({ status, intent: 'order' }), false);
  }
  assert.equal(isMedicationRequestEligibleForDispense({}), false);
});

test('FEFO permission migration is checksum-pinned, metadata-only, and development-targeted', async () => {
  const filename = '20261014_inventory_fefo_override_permission.sql';
  const sql = await readFile(new URL(`../database/migrations/${filename}`, import.meta.url));
  const policyManifest = JSON.parse(await readFile(new URL('../database/migration-out-of-order-policy.json', import.meta.url), 'utf8'));
  const matches = policyManifest.policies.filter((entry) => entry.filename === filename);
  assert.equal(matches.length, 1);
  const [policy] = matches;
  const checksum = createHash('sha256').update(sql).digest('hex');
  assert.equal(policy.version, filename.slice(0, -4));
  assert.equal(policy.sha256, checksum);
  assert.equal(policy.allowOutOfOrder, true);
  assert.deepEqual(policy.dependsOn, [], 'permission metadata uses the baseline RBAC catalog and has no forward-migration dependency');
  assert.deepEqual(policy.targetProjectRefs, ['urcwaqwiqsoiomqovxrf']);
  assert.deepEqual(policy.requiredUniqueIndexes, [{ schema: 'hms', table: 'permissions', columns: ['code'] }]);
  assert.deepEqual(policy.schemaPreconditions, [{ schema: 'hms', table: 'permissions', columns: ['code', 'name', 'module', 'description'] }]);
  const text = sql.toString('utf8');
  assert.match(text, /inventory\.fefo_override/);
  assert.match(text, /ON\s+CONFLICT\s*\(code\)\s+DO\s+NOTHING/i);
  assert.doesNotMatch(text, /hms\.(?:role_permissions|user_roles)\b/i);
  assert.match(text, /LOCK TABLE hms\.permissions/);
});
