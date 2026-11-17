// Contract test (no database) for 20261025_document_permissions.sql.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/document-permissions-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const sql = await readFile('database/migrations/20261025_document_permissions.sql', 'utf8');
const source = await readFile('src/modules/documents/documents.ts', 'utf8');
const created = [...sql.slice(sql.indexOf('INSERT INTO dcp_new_permissions'), sql.indexOf('CREATE TEMP TABLE dcp_new_roles')).matchAll(/\('([a-z_.]+)', '/g)].map((m) => m[1]);
const pairs = [...sql.slice(sql.indexOf('INSERT INTO dcp_grants'), sql.indexOf('CREATE TEMP TABLE dcp_permissions_before')).matchAll(/\('([a-z-]+)', '([a-z_.]+)'\)/g)].map((m) => [m[1], m[2]]);
const has = (role, code) => pairs.some(([r, c]) => r === role && c === code);

test('creates exactly the permissions the documents module enforces, and no delete permission', () => {
  const enforced = [...new Set([...source.matchAll(/PERMISSIONS\.DOCUMENTS\.([A-Z]+)/g)].map((m) => `documents.${m[1].toLowerCase()}`))].sort();
  assert.deepEqual([...created].sort(), enforced);
  assert.ok(!created.includes('documents.delete'));
});

test('retraction is limited to senior clinical roles and admin', () => {
  for (const role of ['doctor', 'surgeon', 'obstetrician', 'midwife', 'admin']) assert.ok(has(role, 'documents.update'), role);
  for (const role of ['nurse', 'receptionist', 'radiology', 'laboratory-technician', 'quality-officer']) assert.ok(!has(role, 'documents.update'), role);
  assert.ok(has('receptionist', 'documents.upload') && has('quality-officer', 'documents.read') && !has('quality-officer', 'documents.upload'));
});

test('additive, no roles created, guarded', () => {
  assert.doesNotMatch(sql, /INSERT INTO dcp_new_roles/);
  assert.doesNotMatch(sql, /DELETE FROM|UPDATE hms\.|smp_|icp_/);
  assert.match(sql, /an existing grant was removed/);
  assert.match(sql, /user-role assignments changed/);
});
