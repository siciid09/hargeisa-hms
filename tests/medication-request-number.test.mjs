// Prescriptions get a readable number when none is entered (found in the browser walkthrough:
// 9 of 12 requests had none, so the pharmacy list could only show the medication name).
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/medication-request-number.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const state = { last: null, calls: [] };
const client = {
  async query(text, values) {
    state.calls.push(text);
    if (/pg_advisory_xact_lock/.test(text)) return { rows: [] };
    if (/MAX\(substring\(mr\.prescription_number/.test(text)) return { rows: [{ last: state.last }] };
    if (/INSERT INTO hms\.medication_requests/.test(text)) return { rows: [{ id: 'mr1', prescription_number: values[4] }] };
    throw new Error('unexpected SQL ' + text.slice(0, 60));
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
const repo = await import('../src/modules/medication-requests/medication-request.repository.ts');
const input = { patientId: 'p1', medicationId: 'm1', intent: 'order', status: 'active' };
const year = new Date().getUTCFullYear();

test('format', () => {
  assert.equal(repo.formatPrescriptionNumber(2026, 7), 'RX-2026-000007');
});

test('no number entered -> next RX number for the organization, under a lock', async () => {
  state.calls = []; state.last = null;
  assert.equal((await repo.createMedicationRequest(ORG, input)).prescription_number, `RX-${year}-000001`);
  assert.match(state.calls[0], /pg_advisory_xact_lock/);
  state.last = 41;
  assert.equal((await repo.createMedicationRequest(ORG, input)).prescription_number, `RX-${year}-000042`);
});

test('an entered number is kept', async () => {
  state.calls = [];
  assert.equal((await repo.createMedicationRequest(ORG, { ...input, prescriptionNumber: ' RX-PAPER-17 ' })).prescription_number, 'RX-PAPER-17');
  assert.ok(!state.calls.some((c) => /MAX\(substring/.test(c)));
});
