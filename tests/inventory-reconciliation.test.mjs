// Stock reconciliation tests (no database): classification, ledger direction rules, report
// shaping, read-only guarantee and permissions.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/inventory-reconciliation.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const permissions = [];
const calls = [];
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      calls.push({ text, values });
      if (/FULL OUTER JOIN ledger/.test(text)) return { rows: [
        { item_code: 'PCM', item_name: 'Paracetamol', unit_of_measure: 'tab', location_name: 'Main', batch_number: 'B1', quantity_on_hand: '70', quantity_reserved: '0', ledger_quantity: '70', movements: '3', last_movement_at: null },
        { item_code: 'AMX', item_name: 'Amoxicillin', unit_of_measure: 'cap', location_name: 'Main', batch_number: 'B2', quantity_on_hand: '55', quantity_reserved: '0', ledger_quantity: '50', movements: '2', last_movement_at: null },
        { item_code: 'ORS', item_name: 'ORS', unit_of_measure: 'sachet', location_name: 'Ward', batch_number: null, quantity_on_hand: '12', quantity_reserved: '0', ledger_quantity: null, movements: null, last_movement_at: null },
      ] };
      if (/bt\.expiry_date < CURRENT_DATE \+ \$3::int/.test(text)) return { rows: [
        { item_code: 'AMX', item_name: 'Amoxicillin', unit_of_measure: 'cap', location_name: 'Main', batch_number: 'B0', expiry_date: '2026-11-01', quantity_on_hand: '5', days_to_expiry: -17 },
        { item_code: 'PCM', item_name: 'Paracetamol', unit_of_measure: 'tab', location_name: 'Main', batch_number: 'B1', expiry_date: '2027-01-10', quantity_on_hand: '70', days_to_expiry: 53 },
      ] };
      if (/HAVING/.test(text)) return { rows: [{ item_code: 'ORS', item_name: 'ORS', unit_of_measure: 'sachet', location_name: 'Ward', minimum_level: '20', reorder_level: '40', available: '12' }] };
      throw new Error('unexpected SQL');
    },
    transaction: async (fn) => fn({}),
  },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { requirePermission: async (_r, code) => { permissions.push(code); return { userId: 'u', organizationId: ORG }; }, requireAnyPermission: async () => ({}), checkPermission: async () => ({ allowed: true }) },
});
const rec = await import('../src/modules/inventory/inventory-reconciliation.ts');

test('classification of balance vs ledger', () => {
  assert.equal(rec.classifyLedgerRow(70, 70), 'balanced');
  assert.equal(rec.classifyLedgerRow(70.0002, 70), 'balanced', 'numeric rounding tolerance');
  assert.equal(rec.classifyLedgerRow(55, 50), 'mismatch');
  assert.equal(rec.classifyLedgerRow(12, null), 'balance_without_history');
  assert.equal(rec.classifyLedgerRow(0, null), 'balanced');
  assert.equal(rec.classifyLedgerRow(null, 8), 'history_without_balance');
  assert.equal(rec.classifyLedgerRow(null, 0), 'balanced');
});

test('ledger direction matches the stock_transactions direction rule', () => {
  assert.match(rec.LEDGER_NET_SQL, /transaction_type IN \('RECEIVE','ADJUSTMENT_IN','TRANSFER'\) AND st\.to_location_id IS NOT NULL/);
  assert.match(rec.LEDGER_NET_SQL, /-st\.quantity[\s\S]*transaction_type IN \('ADJUSTMENT_OUT','DISPENSE','REQUISITION_ISSUE','TRANSFER'\) AND st\.from_location_id IS NOT NULL/);
  assert.deepEqual([...rec.IN_TYPES, ...rec.OUT_TYPES, 'TRANSFER'].sort(), ['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DISPENSE', 'RECEIVE', 'REQUISITION_ISSUE', 'TRANSFER'],
    'covers every type allowed by stock_transactions_type_check');
});

test('report: discrepancies, expired vs expiring, low stock, tenant scope', async () => {
  calls.length = 0;
  const r = await rec.getReconciliation(ORG, { expiringWithinDays: '90' });
  assert.equal(r.balanced, false);
  assert.deepEqual(r.discrepancies.map((d) => [d.itemCode, d.status, d.difference]), [['AMX', 'mismatch', 5], ['ORS', 'balance_without_history', 12]]);
  assert.deepEqual([r.expiredOnHand.length, r.expiringSoon.length], [1, 1]);
  assert.equal(r.lowStock[0].belowMinimum, true);
  assert.deepEqual(r.summary, { positionsChecked: 3, discrepancies: 2, expiredOnHand: 1, expiringSoon: 1, belowMinimum: 1, atOrBelowReorder: 1, expiringWithinDays: 90 });
  for (const c of calls) { assert.equal(c.values[0], ORG); assert.match(c.text, /organization_id = \$1/); }
  await assert.rejects(rec.getReconciliation(ORG, { expiringWithinDays: '999' }), (e) => e.statusCode === 400);
});

test('read-only and needs both stock read permissions', async () => {
  const source = await readFile('src/modules/inventory/inventory-reconciliation.ts', 'utf8');
  assert.doesNotMatch(source, /\b(INSERT INTO|UPDATE hms\.|DELETE FROM)\b/);
  permissions.length = 0;
  const response = await rec.reconciliationHandler({ nextUrl: new URL('http://localhost/api/v1/inventory/reconciliation') });
  assert.equal(response.status, 200);
  assert.deepEqual(permissions, ['stock_balances.read', 'stock_transactions.read']);
});
