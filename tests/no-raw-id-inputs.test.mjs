// Guard: staff must never be asked to type a record ID/UUID during normal work. Pickers in
// src/components/ui/record-pickers.tsx search by what people know instead.
// Allowed: the audit log's investigation filters (Entity ID / Request ID), insurance member
// numbers and national IDs (real-world numbers), and read-only "… ID" detail displays.
//
// Run:
//   node --test tests/no-raw-id-inputs.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const ALLOWED_LABELS = new Set(['Entity ID', 'Request ID', 'Member ID', 'National ID']);

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p)); else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

test('no data-entry field asks for a UUID or raw record ID', async () => {
  const offenders = [];
  for (const file of await files('src/components')) {
    const text = await readFile(file, 'utf8');
    for (const m of text.matchAll(/placeholder="([^"]*(UUID|uuid)[^"]*)"/g)) offenders.push(`${file}: placeholder "${m[1]}"`);
    // Inputs/selects labelled "... ID" (Field/ClinicalTextInput label props or <span> labels directly before an input).
    for (const m of text.matchAll(/<(?:Field|ClinicalTextInput)[^>]*label="([^"]*\bID\b[^"]*)"[^>]*>/g)) {
      const tag = m[0];
      if (ALLOWED_LABELS.has(m[1]) || /^<Field[^>]*>\s*$/.test(tag) && !/name=/.test(tag) && /<Field label=/.test(tag) && /Detail/.test(tag)) continue;
      offenders.push(`${file}: label "${m[1]}"`);
    }
    for (const m of text.matchAll(/<span>([^<]*\bID\b[^<]*)<\/span>\s*<input/g)) if (!ALLOWED_LABELS.has(m[1])) offenders.push(`${file}: span label "${m[1]}"`);
  }
  assert.deepEqual(offenders, []);
});

test('billing forms use the pickers', async () => {
  const billing = await readFile('src/components/modules/billing/billing-workspace.tsx', 'utf8');
  for (const c of ['ChargeTargetFields', 'InvoiceTargetFields', 'PaymentTargetFields', 'PaymentForInvoiceSelect']) assert.ok(billing.includes(`<${c} `), c);
  assert.doesNotMatch(billing, /name="(patientId|encounterId|admissionId|sourceId|invoiceId)"/);
});

test('lists and detail panels do not display record IDs (audit log excepted)', async () => {
  const offenders = [];
  for (const file of await files('src/components')) {
    if (file.includes('audit-activity')) continue; // investigation tool: shows IDs on purpose
    const text = await readFile(file, 'utf8');
    for (const m of text.matchAll(/<code>\{[^}]{0,80}(?:[Ii]d'|_id'|Id\b)[^}]{0,40}\}<\/code>/g)) offenders.push(`${file}: ${m[0].slice(0, 80)}`);
    for (const m of text.matchAll(/\|\| v(?:alue)?\(\w+, '(patientId|encounterId|labOrderId|serviceRequestId)'/g)) offenders.push(`${file}: falls back to ${m[1]}`);
  }
  assert.deepEqual(offenders, []);
});
