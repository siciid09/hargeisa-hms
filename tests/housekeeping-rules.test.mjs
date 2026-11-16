import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TYPES,
  isTerminalTaskStatus,
  nextTaskStatus,
  stableRequestHash,
} from '../src/modules/housekeeping/housekeeping.rules.mjs';

test('bounded task types and queue priority contain no clinical cleaning classifications', () => {
  assert.deepEqual(TASK_TYPES, [
    'routine_cleaning', 'room_turnover', 'discharge_cleaning',
    'scheduled_area_cleaning', 'urgent_cleaning_request', 'special_request',
  ]);
  assert.deepEqual(TASK_PRIORITIES, ['standard', 'urgent']);
  assert.ok(TASK_STATUSES.includes('returned_for_rework'));
  assert.ok(!TASK_TYPES.some((item) => /isolation|sterili|disinfect|infection/i.test(item)));
});

test('requested work can be scheduled, assigned, started, and completed before optional verification', () => {
  assert.equal(nextTaskStatus('requested', 'schedule'), 'scheduled');
  assert.equal(nextTaskStatus('scheduled', 'assign'), 'assigned');
  assert.equal(nextTaskStatus('assigned', 'start'), 'in_progress');
  assert.equal(nextTaskStatus('in_progress', 'complete'), 'completed');
  assert.equal(nextTaskStatus('completed', 'verify'), 'verified');
  assert.equal(isTerminalTaskStatus('verified'), true);
});

test('verification failure follows an explicit reasoned rework path and unstarted work can be cancelled', () => {
  assert.equal(nextTaskStatus('completed', 'rework'), 'returned_for_rework');
  assert.equal(nextTaskStatus('returned_for_rework', 'assign'), 'assigned');
  assert.equal(isTerminalTaskStatus('verified'), true);
  assert.throws(() => nextTaskStatus('verified', 'rework'), { message: 'INVALID_HOUSEKEEPING_TRANSITION' });
  assert.equal(nextTaskStatus('requested', 'cancel'), 'cancelled');
  assert.equal(nextTaskStatus('scheduled', 'cancel'), 'cancelled');
  assert.equal(nextTaskStatus('assigned', 'cancel'), 'cancelled');
  assert.equal(isTerminalTaskStatus('cancelled'), true);
});

test('invalid and terminal transitions fail without silently rewriting task state', () => {
  for (const [status, action] of [
    ['requested', 'complete'], ['scheduled', 'start'], ['completed', 'start'],
    ['verified', 'complete'], ['cancelled', 'start'], ['in_progress', 'cancel'],
  ]) {
    assert.throws(() => nextTaskStatus(status, action), { message: 'INVALID_HOUSEKEEPING_TRANSITION' });
  }
});

test('idempotency hashing normalizes object key order and changes when a command payload changes', () => {
  assert.equal(stableRequestHash({ b: 2, a: { y: 1, x: 0 } }), stableRequestHash({ a: { x: 0, y: 1 }, b: 2 }));
  assert.notEqual(stableRequestHash({ expectedVersion: 1 }), stableRequestHash({ expectedVersion: 2 }));
});
