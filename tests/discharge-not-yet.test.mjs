// Owner feedback 2026-11-18: viewing an admitted (not yet discharged) patient showed
// "Discharge could not be loaded: No discharge record was found". Not discharged yet is a
// normal state: the API answers 200 with null; a missing admission is still 404.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/discharge-not-yet.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const ADMISSION = 'b2000000-0000-4000-8000-000000000001';
const state = { admission: { id: ADMISSION }, discharge: null };
const realRepo = await import(`${sourceUrl('src/modules/discharges/discharge.repository.ts')}?names`).catch(() => ({}));
const stub = Object.fromEntries(Object.keys(realRepo).map((k) => [k, async () => null]));
mock.module(sourceUrl('src/modules/discharges/discharge.repository.ts'), {
  namedExports: { ...stub, findAdmissionScope: async () => state.admission, findDischargeByAdmissionId: async () => state.discharge },
});
const service = await import('../src/modules/discharges/discharge.service.ts');

test('an admitted patient without a discharge returns null (not an error)', async () => {
  state.admission = { id: ADMISSION }; state.discharge = null;
  assert.equal(await service.getDischargeByAdmissionService(ORG, ADMISSION), null);
});

test('a missing admission is still 404', async () => {
  state.admission = null;
  await assert.rejects(service.getDischargeByAdmissionService(ORG, ADMISSION), (e) => e.statusCode === 404);
});

test('the admission screen shows "Not discharged yet." for that case', async () => {
  const ui = await readFile('src/components/modules/admission-detail.tsx', 'utf8');
  assert.match(ui, /'Not discharged yet\.'/);
  assert.match(ui, /setDischarge\(res\.data \?\? null\)/);
});
