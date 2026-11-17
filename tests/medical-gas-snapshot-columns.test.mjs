// Found in the 2026-11-17 role walkthrough: the Medical Gas snapshot (the page's main load)
// failed with 500 'column ml.created_at does not exist'. Every ml.<column> the service reads
// must exist on hms.medical_gas_maintenance_links as created by its migration.
//
// Run:
//   node --test tests/medical-gas-snapshot-columns.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('maintenance-link columns used by the medical gas service exist in the table', async () => {
  const migration = await readFile('database/migrations/20261004_medical_gas_workflow.sql', 'utf8');
  const body = migration.slice(migration.indexOf('CREATE TABLE hms.medical_gas_maintenance_links ('));
  const table = body.slice(0, body.indexOf('\n);'));
  const columns = new Set([...table.matchAll(/^\s{2}([a-z_]+)\s+(?!KEY|CHECK)[a-z]/gm)].map((m) => m[1]).filter((c) => c !== 'constraint'));
  assert.ok(columns.has('linked_at') && !columns.has('created_at'));
  const service = await readFile('src/modules/medical-gas/medical-gas.service.ts', 'utf8');
  const used = [...new Set([...service.matchAll(/\bml\.([a-z_]+)/g)].map((m) => m[1]))];
  const missing = used.filter((c) => !columns.has(c));
  assert.deepEqual(missing, [], `ml columns not in the table: ${missing.join(', ')}`);
});
