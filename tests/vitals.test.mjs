// B9: vital signs with fixed units for outpatients (clinical record) and inpatients (Nursing).
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/vitals.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const v = await import('../src/lib/vitals.ts');

test('filled vitals become coded observations with their fixed unit', () => {
  const { observations, error } = v.vitalsToObservations({ vital_temperature: '37.4', vital_systolic: '120', vital_diastolic: '80', vital_pulse: '' });
  assert.equal(error, undefined);
  assert.deepEqual(observations.map((o) => [o.name, o.valueNumeric, o.unit, o.code]), [
    ['Temperature', 37.4, '°C', '8310-5'],
    ['Systolic blood pressure', 120, 'mmHg', '8480-6'],
    ['Diastolic blood pressure', 80, 'mmHg', '8462-4'],
  ]);
  assert.ok(observations.every((o) => o.codeSystem === 'LOINC' && o.category === 'vital-signs' && o.status === 'final'));
});

test('empty, out-of-range and impossible blood pressure are refused', () => {
  assert.equal(v.vitalsToObservations({}).error, 'Enter at least one vital sign.');
  assert.match(v.vitalsToObservations({ vital_temperature: '73' }).error, /Temperature must be between 30 and 45/);
  assert.match(v.vitalsToObservations({ vital_spo2: '101' }).error, /between 50 and 100/);
  assert.equal(v.vitalsToObservations({ vital_systolic: '80', vital_diastolic: '90' }).error, 'Diastolic pressure must be lower than systolic.');
});

test('clinical record and Nursing both use the shared vitals form', async () => {
  const clinical = await readFile('src/components/modules/clinical-patient-record.tsx', 'utf8');
  assert.match(clinical, /action === 'createVitals'/);
  assert.match(clinical, /\/api\/v1\/patients\/\$\{encodeURIComponent\(patientId\)\}\/observations/);
  const nursing = await readFile('src/components/modules/nursing/nursing-workspace.tsx', 'utf8');
  assert.match(nursing, /VITALS\.map\(\(v\)=>/);
  assert.doesNotMatch(nursing, /placeholder="Configured measurement code"/, 'no free-typed codes or units');
});
