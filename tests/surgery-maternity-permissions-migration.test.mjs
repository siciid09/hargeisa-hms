// Contract test (no database) for 20261024_surgery_maternity_permissions.sql: every permission
// the surgery and maternity pathways enforce is created, and grants follow the agreed roles.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/surgery-maternity-permissions-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const sql = await readFile('database/migrations/20261024_surgery_maternity_permissions.sql', 'utf8');
const { SESSION_RULES } = await import('../src/modules/surgery/surgery.workflow.ts');
const { MATERNITY_RULES } = await import('../src/modules/maternity/maternity.workflow.ts');
const created = [...sql.slice(sql.indexOf('INSERT INTO smp_new_permissions'), sql.indexOf('CREATE TEMP TABLE smp_new_roles')).matchAll(/\('([a-z_.]+)', '/g)].map((m) => m[1]);
const pairs = [...sql.slice(sql.indexOf('INSERT INTO smp_grants'), sql.indexOf('CREATE TEMP TABLE smp_permissions_before')).matchAll(/\('([a-z-]+)', '([a-z_.]+)'\)/g)].map((m) => [m[1], m[2]]);
const has = (role, code) => pairs.some(([r, c]) => r === role && c === code);

test('every permission the pathways enforce is created', () => {
  const enforced = new Set(['surgery.read', 'surgery.schedule', 'maternity.read', ...Object.values(SESSION_RULES).map((r) => r.permission), ...Object.values(MATERNITY_RULES).map((r) => r.permission)]);
  for (const code of enforced) assert.ok(created.includes(code), code);
});

test('surgical team separation', () => {
  assert.ok(has('surgeon', 'surgery.schedule') && has('surgeon', 'surgery.checklist') && has('surgeon', 'surgery.cancel'));
  assert.ok(has('anaesthetist', 'surgery.checklist') && has('anaesthetist', 'surgery.recovery') && !has('anaesthetist', 'surgery.schedule'));
  assert.ok(has('theatre-nurse', 'surgery.checklist') && has('theatre-nurse', 'surgery.recovery') && !has('theatre-nurse', 'surgery.cancel'));
  assert.ok(has('doctor', 'surgery_cases.create') && !has('doctor', 'surgery.checklist'), 'doctors request, the theatre team runs the checklist');
});

test('maternity: midwives and obstetricians run the pathway; obstetricians can request a caesarean', () => {
  for (const role of ['midwife', 'obstetrician']) for (const code of ['antenatal.create', 'labor.create', 'labor.update', 'deliveries.create', 'postpartum.create', 'postpartum.update']) assert.ok(has(role, code), `${role} ${code}`);
  assert.ok(has('obstetrician', 'surgery_cases.create') && !has('midwife', 'surgery_cases.create'));
  assert.ok(!has('nurse', 'deliveries.create') && has('nurse', 'maternity.read'));
});

test('additive and safe', () => {
  for (const [, code] of pairs) { assert.doesNotMatch(code, /\.delete$/); assert.doesNotMatch(code, /^(roles|permissions|users|organizations)\./); }
  assert.match(sql, /an existing grant was removed/);
  assert.match(sql, /user-role assignments changed/);
  assert.doesNotMatch(sql, /icp_/);
  assert.doesNotMatch(sql, /DELETE FROM|UPDATE hms\./);
});
