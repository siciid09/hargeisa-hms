// Owner feedback 2026-11-18 (B6): "no free typing where a choice exists". Free text had already
// produced values like 'ghg' (encounter type), '7' (dose unit) and 'erte' (unit of measure).
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/form-choices.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const o = await import('../src/lib/form-options.ts');

test('choices keep an older free-text value visible instead of blanking it', () => {
  assert.equal(o.choices(o.ROUTES, 'oral'), o.ROUTES);
  const withOld = o.choices(o.ROUTES, 'by mouth');
  assert.equal(withOld.length, o.ROUTES.length + 1);
  assert.deepEqual(withOld.at(-1), { value: 'by mouth', label: 'by mouth (old value)' });
  assert.equal(o.choices(o.ROUTES, '').length, o.ROUTES.length);
  assert.equal(o.optionsFor(o.DOSE_UNITS, 'doseUnit')({ doseUnit: 'tablet' }), o.DOSE_UNITS);
});

test('preset values match what the API and existing good data use', () => {
  for (const c of o.CURRENCIES) assert.match(c.value, /^[A-Z]{3}$/, 'billing accepts 3-letter currency codes only');
  for (const v of ['outpatient', 'inpatient']) assert.ok(o.ENCOUNTER_TYPES.some((c) => c.value === v));
  for (const v of ['oral']) assert.ok(o.ROUTES.some((c) => c.value === v));
  for (const v of ['tablet', 'capsule', 'mg']) assert.ok(o.DOSE_UNITS.some((c) => c.value === v));
  assert.ok(o.UNITS_OF_MEASURE.some((c) => c.value === 'pack'));
  assert.ok(o.DISPENSE_UNITS.some((c) => c.value === 'pack') && o.DISPENSE_UNITS.some((c) => c.value === 'tablet'), 'dispense unit must be able to match the inventory unit');
  for (const list of Object.values(o).filter(Array.isArray)) {
    const values = list.map((c) => c.value);
    assert.equal(new Set(values).size, values.length, 'no duplicate values');
  }
});

test('free-text fields with a fixed set of answers are now dropdowns', async () => {
  const read = (f) => readFile(`src/components/modules/${f}`, 'utf8');
  const clinical = await read('clinical-patient-record.tsx');
  for (const name of ['encounterType', 'serviceType', 'priority', 'dischargeDisposition', 'noteType', 'allergyType', 'clinicalStatus', 'verificationStatus', 'category', 'severity', 'doseUnit', 'route', 'frequencyText', 'unit', 'handoverType', 'participantRole']) {
    assert.doesNotMatch(clinical, new RegExp(`name: '${name}', label: '[^']+', type: 'text'`), `clinical record: ${name}`);
  }
  assert.match(await read('pharmacy-workspace.tsx'), /name: 'route', label: 'Route', type: 'select'/);
  assert.match(await read('admission-detail.tsx'), /options=\{ADMISSION_TYPES\}[\s\S]*options=\{TRANSFER_TYPES\}[\s\S]*options=\{ORDER_PRIORITIES\}/);
  assert.match(await read('admissions-workspace.tsx'), /options=\{ADMISSION_TYPES\}[^]*emptyLabel="Any"/);
  assert.match(await read('referrals-workspace.tsx'), /options=\{REFERRAL_TYPES\}/);
  assert.match(await read('procurement/procurement-workspace.tsx'), /options=\{CURRENCIES\}/);
  assert.match(await read('settings-workspace.tsx'), /key === 'defaultCurrency' \? <ChoiceSelect/);
  assert.match(await read('organization-management.tsx'), /key === 'defaultCurrency' \? <ChoiceSelect/);
  assert.match(await read('pharmacy-inventory-workspace.tsx'), /name: 'unitOfMeasure', label: 'Unit of measure', required: true, type: 'select'/);
  assert.match(await read('laboratory/laboratory-results.tsx'), /field\.key === 'unit' \? <ChoiceSelect[^>]*options=\{LAB_UNITS\}/);
  const blood = await read('blood-bank-workspace.tsx');
  for (const name of ['sexAtBirth', 'donorType', 'donationType', 'priority', 'condition', 'severity', 'observationType']) assert.match(blood, new RegExp(`name: '${name}', label: '[^']+'[^}]*type: '(select|priority)'`), `blood bank: ${name}`); // priority: coloured buttons (note 72)
});
