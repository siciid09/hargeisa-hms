import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionNursingTask,
  clampNursingPage,
  isValidFluidEntry,
} from '../src/modules/nursing/nursing-workflow.rules.mjs';

test('Nursing task transitions allow forward progress and terminal cancellation only', () => {
  assert.equal(canTransitionNursingTask('pending', 'in_progress'), true);
  assert.equal(canTransitionNursingTask('pending', 'completed'), false);
  assert.equal(canTransitionNursingTask('pending', 'cancelled'), true);
  assert.equal(canTransitionNursingTask('in_progress', 'completed'), true);
  assert.equal(canTransitionNursingTask('in_progress', 'cancelled'), true);
  assert.equal(canTransitionNursingTask('completed', 'pending'), false);
  assert.equal(canTransitionNursingTask('cancelled', 'in_progress'), false);
  assert.equal(canTransitionNursingTask('in_progress', 'pending'), false);
});

test('fluid entry rules reject negative/non-finite amounts and invalid direction/category pairs', () => {
  assert.equal(isValidFluidEntry('intake', 'oral', 250), true);
  assert.equal(isValidFluidEntry('output', 'urine', 400), true);
  assert.equal(isValidFluidEntry('intake', 'urine', 4), false);
  assert.equal(isValidFluidEntry('output', 'iv', 4), false);
  assert.equal(isValidFluidEntry('intake', 'oral', -1), false);
  assert.equal(isValidFluidEntry('intake', 'oral', Number.NaN), false);
});

test('Nursing worklists use bounded deterministic pagination values', () => {
  assert.deepEqual(clampNursingPage('500', '-8'), { limit: 100, offset: 0 });
  assert.deepEqual(clampNursingPage('bad', 'bad'), { limit: 50, offset: 0 });
});
