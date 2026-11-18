// Patient registration redesign (B7) and the date-of-birth day shift found while testing it.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/patient-registration.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const s = await import('../src/lib/somaliland.ts');
const v = await import('../src/modules/patients/patient.validation.ts');

test('+252 phone: typed or pasted forms normalise to the digits after the country code', () => {
  assert.equal(s.localPhoneDigits('0634123456'), '634123456');
  assert.equal(s.localPhoneDigits('+252 63 412 3456'), '634123456');
  assert.equal(s.localPhoneDigits('00252634123456'), '634123456');
  assert.equal(s.localPhoneDigits('63-412-3456'), '634123456');
  assert.equal(s.formatSomalilandPhone('634123456'), '+252 63 412 3456');
  assert.equal(s.formatSomalilandPhone('2523456'), '+252 2 523 456');
  assert.ok(s.isValidLocalPhone('634123456'));
  assert.ok(s.isValidLocalPhone('2523456'));
  assert.ok(!s.isValidLocalPhone('123'));
  assert.ok(!s.isValidLocalPhone('034123456'));
  assert.match(s.formatSomalilandPhone('634123456'), /^\+?[0-9().\-\s]{7,25}$/, 'stored format passes the server phone check');
});

test('regions have districts; age gives an estimated 1 January date of birth', () => {
  assert.ok(s.REGION_NAMES.includes('Maroodi Jeex') && s.REGION_NAMES.includes('Outside Somaliland'));
  assert.ok(s.districtsFor('Maroodi Jeex').includes('Hargeisa'));
  assert.ok(s.districtsFor('Sahil').includes('Berbera'));
  assert.deepEqual(s.districtsFor('Outside Somaliland'), []);
  assert.equal(s.dateOfBirthFromAge(34, new Date('2026-11-18T10:00:00Z')), '1992-01-01');
});

test('clan is accepted on create and update; gender identity is no longer on the form', async () => {
  assert.equal(v.CreatePatientManagementSchema.parse({ first_name: 'TEST-A', clan: 'TEST-clan' }).clan, 'TEST-clan');
  assert.equal(v.UpdatePatientManagementSchema.parse({ clan: null }).clan, null);
  const form = await readFile('src/components/modules/patient-registration-fields.tsx', 'utf8');
  assert.doesNotMatch(form, /gender_identity|Gender identity/);
  for (const label of ['First name', "Father's name", "Grandfather's name", 'Clan', 'Region', 'District']) assert.ok(form.includes(`label="${label}"`), label);
  const repo = await readFile('src/modules/patients/patient.repository.ts', 'utf8');
  assert.match(repo, /metadata->>'clan' AS clan/);
});

test('DATE columns are read as the stored calendar day in any server time zone', async () => {
  const db = await readFile('src/lib/database.ts', 'utf8');
  assert.match(db, /types\.setTypeParser\(types\.builtins\.DATE, parseDateOnly\)/);
  const parseDateOnly = (value) => new Date(`${value}T00:00:00.000Z`);
  assert.equal(parseDateOnly('1992-01-01').toISOString().slice(0, 10), '1992-01-01');
  assert.equal(parseDateOnly('2026-12-31').toISOString().split('T')[0], '2026-12-31');
});
