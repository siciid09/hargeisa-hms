// Contract test (no database) for 20261027_doctor_lab_catalog_read.sql.
// Role walkthrough 2026-11-17: doctors could create lab orders but not read the test catalog the
// order form (and API) require, so no doctor could order a lab test.
//
// Run:
//   node --test tests/doctor-lab-catalog-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const sql = await readFile('database/migrations/20261027_doctor_lab_catalog_read.sql', 'utf8');
const pairs = [...sql.slice(sql.indexOf('INSERT INTO lcp_grants'), sql.indexOf('CREATE TEMP TABLE lcp_permissions_before')).matchAll(/\('([a-z-]+)', '([a-z_.]+)'\)/g)].map((m) => `${m[1]}:${m[2]}`);

test('grants exactly lab_test_catalog.read to doctor', () => {
  assert.deepEqual(pairs, ['doctor:lab_test_catalog.read']);
});

test('creates no permissions or roles and keeps the guards', () => {
  assert.doesNotMatch(sql, /INSERT INTO lcp_new_(permissions|roles)/);
  assert.doesNotMatch(sql, /DELETE FROM|UPDATE hms\.|icp_|dcp_/);
  assert.match(sql, /unknown permissions/);
  assert.match(sql, /an existing grant was removed/);
  assert.match(sql, /user-role assignments changed/);
});

test('the lab order form needs both permissions the doctor will then hold', async () => {
  const ui = await readFile('src/components/modules/laboratory/laboratory-orders.tsx', 'utf8');
  assert.match(ui, /permissions\.has\('lab_orders\.create'\) && permissions\.has\('patients\.read'\) && permissions\.has\('lab_test_catalog\.read'\)/);
});
