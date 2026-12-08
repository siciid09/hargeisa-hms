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
  assert.match(ui, /str\(row,'invoice_number'\)\} · \$\{patientOf\(row\)\} · \$\{mrnOf\(row\)\}/);
  assert.match(ui, /label="Balance"[^\n]*label="Total"/);
  assert.doesNotMatch(ui, /'total_amount','currency'|'amount','currency'|'currency','price'/);
  assert.match(service, /FROM hms\.invoices i LEFT JOIN hms\.patients pn/);
  assert.match(service, /LEFT JOIN hms\.patients pn ON pn\.id=ec\.patient_id/);
  assert.match(service, /patientSearchSql\('pn', '\$3'\)/, 'invoice search also finds the patient');
  assert.match(service, /const recent = await client\.query\(`SELECT [^`]*patient_name,pn\.medical_record_number FROM hms\.invoices i LEFT JOIN hms\.patients pn/, 'recent invoices name the patient');
});

test('rows: readable dates, whole quantities, linked patient, "No account yet"', () => {
  assert.match(ui, /formatDate\(str\(row, key\)/);
  assert.match(ui, /String\(Number\(str\(row, 'quantity'/);
  assert.match(ui, /<RecordLink kind="patient" id=\{str\(r,'patient_id'\)\}>/);
  assert.match(ui, /No account yet/);
});

test('a list refresh keeps the invoice that was just opened', () => {
  assert.match(ui, /setData\(\(prev\)=>\(\{\.\.\.i,selectedInvoice:prev\.selectedInvoice\}\)\)/);
});
