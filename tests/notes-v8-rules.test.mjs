// Hand test notes v8 (53, 55, 68): impossible vital signs, future times, blood pressure order, donor age and phone.
import test from 'node:test';
import assert from 'node:assert/strict';

const v = await import('../src/lib/vitals.ts');
const icu = await import('../src/modules/icu-workflow/icu-workflow.validation.ts');
const donor = await import('../src/lib/blood-donor.ts');

test('blood pressure: both numbers and the first one higher', () => {
  assert.equal(v.bloodPressureProblem(undefined, undefined), null);
  assert.equal(v.bloodPressureProblem(120, 80), null);
  assert.match(v.bloodPressureProblem(50, 146), /50\/146 is not possible/);
  assert.match(v.bloodPressureProblem(80, 80), /not possible/);
  assert.match(v.bloodPressureProblem(null, 14), /both blood pressure numbers/);
});

test('ICU monitoring refuses impossible values, a lone pressure and a future time', () => {
  const issues = (body) => { const r = icu.createMonitoringSchema.safeParse(body); return r.success ? [] : r.error.issues.map((i) => i.message); };
  assert.deepEqual(issues({ heartRate: 88, temperature: 37.2, systolicBp: 120, diastolicBp: 75, recordedAt: new Date().toISOString() }), []);
  assert.match(issues({ heartRate: 3 }).join(' '), /Heart rate must be between 20 and 250/);
  assert.match(issues({ temperature: 56 }).join(' '), /Temperature must be between 30 and 45/);
  assert.match(issues({ diastolicBp: 14 }).join(' '), /Diastolic blood pressure must be between|both blood pressure numbers/);
  assert.match(issues({ diastolicBp: 70 }).join(' '), /both blood pressure numbers/);
  assert.match(issues({ heartRate: 80, recordedAt: new Date(Date.now() + 3 * 3600_000).toISOString() }).join(' '), /cannot be in the future/);
  assert.match(issues({ oxygenSaturation: 120 }).join(' '), /Oxygen saturation/);
});

test('ICU flags use the same ranges as the rest of the HMS', () => {
  assert.equal(v.icuFlag('heartRate', 75), null);
  assert.equal(v.icuFlag('heartRate', 35).critical, true);
  assert.equal(v.icuFlag('temperature', 38).critical, false);
  assert.equal(v.icuFlag('meanArterialPressure', 70), null);
});

test('blood donor: 17-65 years, date in the past, Somaliland phone', () => {
  const today = '2026-12-01';
  assert.equal(donor.donorAgeProblem('1990-01-01', today), null);
  assert.match(donor.donorAgeProblem('2026-12-08', today), /cannot be in the future/);
  assert.match(donor.donorAgeProblem('2010-06-01', today), /17 to 65 .* is 16/);
  assert.match(donor.donorAgeProblem('1950-01-01', today), /is 76/);
  assert.match(donor.donorAgeProblem(null, today), /date of birth, or the age/);
  assert.equal(donor.donorAgeProblem('2009-12-01', today), null); // 17 today
  assert.match(donor.donorPhoneProblem('gkjgkl'), /valid phone/);
  assert.equal(donor.donorPhoneProblem('063 412 3456'), null);
  assert.equal(donor.donorPhone('0634123456'), '+252 63 412 3456');
});
