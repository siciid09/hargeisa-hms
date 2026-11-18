// D12 small clarity fixes to the current billing screens (no model change).
//
// Run:
//   node --test tests/billing-clarity.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const ui = await readFile('src/components/modules/billing/billing-workspace.tsx', 'utf8');
const service = await readFile('src/modules/billing/billing.service.ts', 'utf8');

test('lists show who the bill is for, without a separate currency column', () => {
  assert.match(ui, /\['invoice_number','patient_name','status','balance_amount','total_amount','invoice_date','medical_record_number'\]/);
  assert.match(ui, /\['patient_name','description','total_amount','status'/);
  assert.doesNotMatch(ui, /'total_amount','currency'|'amount','currency'|'currency','price'/);
  assert.match(service, /FROM hms\.invoices i LEFT JOIN hms\.patients pn/);
  assert.match(service, /LEFT JOIN hms\.patients pn ON pn\.id=ec\.patient_id/);
  assert.match(service, /patientSearchSql\('pn', '\$3'\)/, 'invoice search also finds the patient');
});

test('cells: readable dates, whole quantities, linked patient, "No account yet"', () => {
  assert.match(ui, /function cell\(row: Row, key: string\)/);
  assert.match(ui, /fmtDate\(v, \/_at\$\/\.test\(key\)\)/);
  assert.match(ui, /key === 'quantity'[^\n]*String\(Number\(/);
  assert.match(ui, /<RecordLink kind="patient" id=\{id\}>/);
  assert.match(ui, /No account yet/);
  assert.match(ui, /\{cell\(row,key\)\}/);
});

test('a list refresh keeps the invoice that was just opened', () => {
  assert.match(ui, /setData\(\(prev\)=>\(\{\.\.\.i,selectedInvoice:prev\.selectedInvoice\}\)\)/);
  assert.match(ui, /grid-cols-\[minmax\(0,/, 'panels cannot push each other off-screen');
});
