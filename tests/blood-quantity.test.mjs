// Note 140 (safety): unusual blood amounts for the patient's age need a confirm step with a reason.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ageBand, ageInDays, ageText, unusualBloodAmount } from '../src/lib/blood-quantity.ts';

const today = new Date('2026-12-08T09:00:00Z');
test('age bands and plain age', () => {
  assert.equal(ageBand(ageInDays('2026-12-02', today)), 'baby');
  assert.equal(ageText(ageInDays('2026-12-02', today)), '6 days');
  assert.equal(ageBand(ageInDays('2019-01-01', today)), 'child');
  assert.equal(ageBand(ageInDays('1990-01-01', today)), 'adult');
  assert.equal(ageBand(null), 'unknown');
});

test('28 units for a newborn is flagged; 1 unit is not', () => {
  const newborn = ageInDays('2026-12-07', today);
  assert.match(unusualBloodAmount(28, newborn), /28 units is a very large amount for a baby/);
  assert.equal(unusualBloodAmount(1, newborn), null);
});

test('limits for children and adults', () => {
  assert.equal(unusualBloodAmount(2, ageInDays('2019-01-01', today)), null);
  assert.match(unusualBloodAmount(3, ageInDays('2019-01-01', today)), /a child/);
  assert.equal(unusualBloodAmount(4, ageInDays('1990-01-01', today)), null);
  assert.match(unusualBloodAmount(5, ageInDays('1990-01-01', today)), /more than 4 is unusual/);
});
