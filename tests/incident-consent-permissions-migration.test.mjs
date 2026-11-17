// Contract test (no database) for 20261023_incident_consent_permissions.sql: the codes it
// creates match the app catalog and the modules, and the grants follow the agreed policy.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/incident-consent-permissions-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const sql = await readFile('database/migrations/20261023_incident_consent_permissions.sql', 'utf8');
const { PERMISSIONS } = await import('../src/lib/permission-codes.ts');
const created = [...sql.slice(sql.indexOf('INSERT INTO icp_new_permissions'), sql.indexOf('CREATE TEMP TABLE icp_new_roles')).matchAll(/\('([a-z_.]+)', '/g)].map((m) => m[1]);
const pairs = [...sql.slice(sql.indexOf('INSERT INTO icp_grants (role_code, permission_code) VALUES'), sql.indexOf('CREATE TEMP TABLE icp_permissions_before')).matchAll(/\('([a-z-]+)', '([a-z_.]+)'\)/g)].map((m) => [m[1], m[2]]);
const reporters = sql.match(/unnest\(ARRAY\[([^\]]+)\]\)/)[1].match(/'([a-z-]+)'/g).map((s) => s.slice(1, -1));
const has = (role, code) => pairs.some(([r, c]) => r === role && c === code) || (code === 'incidents.create' && reporters.includes(role));

test('created codes are exactly the incident and consent codes the modules use', () => {
  const catalog = [...Object.values(PERMISSIONS.INCIDENTS), ...Object.values(PERMISSIONS.CONSENTS)].filter((c) => c !== 'consents.update');
  assert.deepEqual([...created].sort(), [...catalog].sort());
});

test('every staff role can report an incident, including the new roles', () => {
  for (const role of ['doctor', 'nurse', 'midwife', 'laboratory-technician', 'radiology', 'pharmacist', 'receptionist', 'billing-officer', 'department-head', 'quality-officer']) {
    assert.ok(reporters.includes(role), role);
  }
});

test('review separation: department head signs off first, quality officer signs off and closes', () => {
  assert.ok(has('department-head', 'incidents.department_review'));
  assert.ok(!has('department-head', 'incidents.quality_review'));
  assert.ok(!has('department-head', 'incidents.close'));
  assert.ok(has('quality-officer', 'incidents.quality_review') && has('quality-officer', 'incidents.close'));
  assert.ok(!has('quality-officer', 'incidents.department_review'));
  for (const role of ['doctor', 'nurse', 'receptionist']) assert.ok(!has(role, 'incidents.read'), `${role} sees only own reports`);
});

test('consents: clinicians record and withdraw; reception and billing do not', () => {
  for (const role of ['doctor', 'nurse', 'midwife']) for (const code of ['consents.read', 'consents.create', 'consents.withdraw']) assert.ok(has(role, code), `${role} ${code}`);
  for (const role of ['receptionist', 'billing-officer', 'pharmacist']) assert.ok(!has(role, 'consents.create'), role);
});

test('additive and safe: no deletes, no admin permissions, postflight checks present', () => {
  for (const [, code] of pairs) {
    assert.doesNotMatch(code, /\.delete$/);
    assert.doesNotMatch(code, /^(roles|permissions|users|organizations)\./);
  }
  assert.match(sql, /an existing grant was removed/);
  assert.match(sql, /user-role assignments changed/);
  assert.doesNotMatch(sql, /DELETE FROM|UPDATE hms\./);
});
