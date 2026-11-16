import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../database/migrations/20260926_laboratory_workflow.sql', import.meta.url), 'utf8');

test('laboratory migration is forward-only and preserves the legacy test reference', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS hms\.lab_order_items/i);
  assert.match(migration, /INSERT INTO hms\.lab_order_items[\s\S]+FROM hms\.lab_orders lo[\s\S]+WHERE NOT EXISTS/i);
  assert.match(migration, /LEGACY-UNSPECIFIED/);
  assert.match(migration, /LEGACY-UNRESOLVED/);
  assert.match(migration, /legacy_test_id_snapshot/);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|COLUMN)\b/i);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+hms\.lab_/i);
  assert.doesNotMatch(migration, /UPDATE\s+hms\.lab_orders\s+SET\s+test_id\s*=\s*NULL/i);
});

test('unknown legacy order status fails preflight and no catch-all maps it to submitted', () => {
  assert.match(migration, /unrecognized hms\.lab_orders\.status values/);
  assert.match(migration, /NOT IN \('draft','ordered','submitted','in_progress','completed','cancelled'\)/);
  assert.doesNotMatch(migration, /ELSE\s+'submitted'/i);
});

test('migration adds versioned result snapshots and workflow-scoped permissions only', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS hms\.lab_result_versions/i);
  assert.match(migration, /correction_reason text NOT NULL/i);
  assert.match(migration, /lab_results\.verify/);
  assert.match(migration, /lab_results\.correct/);
  assert.match(migration, /ON CONFLICT \(code\) DO UPDATE SET/i);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+hms\.role_permissions/i);
  assert.doesNotMatch(migration, /\bNOT VALID\b/i);
  assert.match(migration, /n\.nspname='hms' AND t\.relname=constraint_spec\.table_name AND c\.conname=constraint_spec\.constraint_name/);
});

test('migration links results to order items and protects critical finalization and patient/order keys', () => {
  assert.match(migration, /lab_order_item_id uuid/);
  assert.match(migration, /lab_results_order_item_order_fk/);
  assert.match(migration, /lab_results_specimen_order_fk/);
  assert.match(migration, /lab_results_order_patient_fk/);
  assert.match(migration, /lab_results_critical_final_notification_check/);
  assert.match(migration, /VALIDATE CONSTRAINT/);
});

test('migration protects catalog tenant boundaries and accession uniqueness in PostgreSQL', () => {
  assert.match(migration, /enforce_lab_order_item_organization/);
  assert.match(migration, /different organization/);
  assert.match(migration, /specimens_patient_accession_key/);
  assert.match(migration, /duplicate patient\/accession pairs/);
});

test('read-only live inspection fixture is represented without inventing a test', () => {
  const liveOrders = [
    { orderId: '74000000-0000-0000-0000-000000000001', status: 'completed', testId: null },
    { orderId: '9b41d96f-16c8-48c7-9417-b3d7dd86b4b3', status: 'ordered', testId: '2acda2c1-e78a-451b-9b73-66f0acc156d3', code: 'CBC-P14-001', active: true },
  ];
  assert.equal(liveOrders[0].testId, null);
  assert.equal(liveOrders[1].code, 'CBC-P14-001');
  assert.equal(liveOrders[1].active, true);
  assert.match(migration, /LEFT JOIN hms\.lab_test_catalog c ON c\.id = lo\.test_id AND c\.organization_id=p\.organization_id/);
});
