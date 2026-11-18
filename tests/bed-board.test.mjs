// C11: bed board grouping, bed states and patient privacy.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/bed-board.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: async () => ({ rows: [] }), transaction: async (fn) => fn({}) } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: { requirePermission: async () => ({}), checkPermission: async () => ({ allowed: false }) } });
const board = await import('../src/modules/beds/bed-board.ts');

const ward = { ward_id: 'w1', ward_name: 'Female ward', ward_code: 'FW', ward_type: 'general', facility_id: 'f1', facility_name: 'Main' };
const rows = [
  { ...ward, bed_id: 'b1', bed_number: '1', operational_status: 'available', bed_active: true, room_number: '101', assignment_id: 'ba1', assigned_at: '2026-11-17T08:00:00Z', patient_id: 'p1', admission_id: 'a1', admission_number: 'ADM-1', patient_name: 'TEST-Amina Ali', patient_mrn: 'MRN-1' },
  { ...ward, bed_id: 'b2', bed_number: '2', operational_status: 'available', bed_active: true, room_number: '101' },
  { ...ward, bed_id: 'b3', bed_number: '3', operational_status: 'maintenance', bed_active: true, room_number: '102' },
  { ward_id: 'w2', ward_name: 'Empty ward', facility_id: 'f1', facility_name: 'Main', bed_id: null },
];

test('groups beds by ward with occupied / free / out-of-use totals', () => {
  const [w1, w2] = board.groupBoard(rows, true);
  assert.deepEqual(w1.totals, { beds: 3, occupied: 1, free: 1, unavailable: 1 });
  assert.deepEqual(w1.beds.map((b) => board.bedState(b)), ['occupied', 'free', 'unavailable']);
  assert.equal(w1.beds[0].patientName, 'TEST-Amina Ali');
  assert.equal(w1.beds[0].patientId, 'p1');
  assert.equal(w1.beds[0].admissionNumber, 'ADM-1');
  assert.deepEqual(w2.totals, { beds: 0, occupied: 0, free: 0, unavailable: 0 }, 'a ward without beds still appears');
});

test('without patient access the board shows "Occupied", not who', () => {
  const [w1] = board.groupBoard(rows, false);
  assert.equal(w1.beds[0].patientName, 'Occupied');
  assert.equal(w1.beds[0].patientId, null);
  assert.equal(w1.beds[0].patientMrn, null);
  assert.equal(w1.beds[0].admissionNumber, null);
});

test('rejects a bad facility filter', async () => {
  await assert.rejects(board.getBedBoard('org', { facilityId: 'x' }, true), /Invalid bed board filters/);
  await assert.rejects(board.getBedBoard('org', { other: '1' }, true), /Invalid bed board filters/);
});
