// Contract test (no database): migration 20261022 is exactly the rendering of
// database/role-permission-mapping.json, and the mapping follows the safety rules.
//
// Run:
//   node --test tests/role-permission-mapping-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { loadRoleMapping } from '../scripts/role-permission-mapping.mjs';
import { ROLE_MAPPING_MIGRATION, renderRoleMappingMigration } from '../scripts/generate-role-mapping-migration.mjs';

const roles = await loadRoleMapping();

test('the committed migration is the exact rendering of the reviewed mapping', async () => {
  const committed = (await readFile(ROLE_MAPPING_MIGRATION, 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(committed, renderRoleMappingMigration(roles));
});

test('no role receives delete or administration permissions', () => {
  for (const [code, role] of Object.entries(roles)) {
    for (const permission of role.permissions) {
      assert.doesNotMatch(permission, /\.delete$/, `${code}: ${permission}`);
      assert.doesNotMatch(permission, /^(roles|permissions|users|organizations)\./, `${code}: ${permission}`);
    }
  }
});

test('finance approvals stay with the finance roles', () => {
  for (const [code, role] of Object.entries(roles)) {
    for (const permission of role.permissions) {
      assert.doesNotMatch(permission, /^(billing\.(discounts|refunds)\.approve|expenses\.|purchase_orders\.approve|claims\.approve)/, `${code}: ${permission}`);
    }
  }
});

test('the agreed standard roles are present and the new ones are created', () => {
  assert.deepEqual(Object.keys(roles).sort(), ['billing-officer', 'doctor', 'laboratory-technician', 'laboratory-verifier', 'midwife', 'nurse', 'pharmacist', 'radiology', 'receptionist']);
  assert.deepEqual(Object.entries(roles).filter(([, r]) => r.create).map(([c]) => c).sort(), ['midwife', 'pharmacist', 'radiology', 'receptionist']);
});

test('safety-critical separations hold', () => {
  const has = (role, permission) => roles[role].permissions.includes(permission);
  assert.ok(!has('laboratory-technician', 'lab_results.verify'), 'technicians cannot verify results');
  assert.ok(has('laboratory-verifier', 'lab_results.verify'));
  assert.ok(!has('receptionist', 'clinical_notes.read'), 'reception sees no clinical notes');
  assert.ok(!has('pharmacist', 'medication_requests.create'), 'pharmacists dispense, they do not prescribe');
  assert.ok(has('doctor', 'medication_requests.create') && !has('nurse', 'medication_requests.create'), 'only doctors prescribe');
  assert.ok(has('nurse', 'medication_administrations.create'));
  assert.ok(!has('billing-officer', 'clinical_notes.read'));
});
