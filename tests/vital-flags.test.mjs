// M2 (owner 2026-11-23): abnormal vital signs are flagged (usual adult ranges; red when critical).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { vitalFlag, VITALS } = await import('../src/lib/vitals.ts');
const code = (key) => VITALS.find((v) => v.key === key).code;

test('normal values are not flagged', () => {
  for (const [key, value] of [['temperature', 37.4], ['pulse', 72], ['systolic', 120], ['diastolic', 80], ['respiratory', 16], ['spo2', 98], ['glucose', 5.5], ['pain', 3]]) {
    assert.equal(vitalFlag(code(key), value), null, key);
  }
  assert.equal(vitalFlag(code('weight'), 61.5), null, 'weight has no range');
});

test('outside the usual range is High / Low; beyond the critical limit is Very high / Very low', () => {
  assert.deepEqual([vitalFlag(code('temperature'), 38.2).label, vitalFlag(code('temperature'), 38.2).critical], ['High', false]);
  assert.equal(vitalFlag(code('temperature'), 39.8).label, 'Very high');
  assert.equal(vitalFlag(code('spo2'), 92).label, 'Low');
  assert.equal(vitalFlag(code('spo2'), 88).label, 'Very low');
  assert.equal(vitalFlag(code('pulse'), 135).label, 'Very high');
  assert.equal(vitalFlag(code('systolic'), 150).label, 'High');
  assert.equal(vitalFlag(code('glucose'), 2.5).label, 'Very low');
  assert.equal(vitalFlag(code('pain'), 9).label, 'Very high');
  assert.match(vitalFlag(code('temperature'), 38.2).range, /adult range 36–37.5 °C/);
});

test('found by name too, and blanks or text are ignored', () => {
  assert.equal(vitalFlag('Temperature', '38.6').label, 'High');
  assert.equal(vitalFlag('Temperature', ''), null);
  assert.equal(vitalFlag('Temperature', 'not taken'), null);
  assert.equal(vitalFlag('Unknown thing', 99), null);
});
