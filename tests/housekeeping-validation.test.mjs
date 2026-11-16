import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HousekeepingInputError,
  parseCreateTaskInput,
  parseHousekeepingListInput,
  parseTaskActionInput,
} from '../src/modules/housekeeping/housekeeping.validation.ts';

const facilityId = '00000000-0000-4000-8000-000000000001';
const departmentId = '00000000-0000-4000-8000-000000000002';
const locationId = '00000000-0000-4000-8000-000000000003';
const staffId = '00000000-0000-4000-8000-000000000004';

test('request validation accepts canonical facility, department, and optional location fields only', () => {
  assert.deepEqual(parseCreateTaskInput({
    facilityId, departmentId, locationId, taskType: 'room_turnover', title: 'Prepare room',
    description: 'Operational request', priority: 'urgent',
  }), {
    facilityId, departmentId, locationId, taskType: 'room_turnover', title: 'Prepare room',
    description: 'Operational request', priority: 'urgent',
  });
  assert.throws(() => parseCreateTaskInput({
    facilityId, taskType: 'routine_cleaning', title: 'Area clean', organizationId: facilityId,
  }), HousekeepingInputError);
  assert.throws(() => parseCreateTaskInput({
    facilityId, taskType: 'isolation_cleaning', title: 'Area clean',
  }), HousekeepingInputError);
});

test('queue filters validate bounded status, priority, identifiers, and unknown keys', () => {
  assert.deepEqual(parseHousekeepingListInput(new URLSearchParams({
    facilityId, departmentId, status: 'in_progress', priority: 'urgent', search: 'room', limit: '25',
  })), {
    facilityId, departmentId, status: 'in_progress', priority: 'urgent', search: 'room', limit: 25,
  });
  assert.throws(() => parseHousekeepingListInput(new URLSearchParams({ status: 'closed' })), HousekeepingInputError);
  assert.throws(() => parseHousekeepingListInput(new URLSearchParams({ actorId: staffId })), HousekeepingInputError);
});

test('action payloads require optimistic versions and explicit authorized targets or reasons', () => {
  assert.deepEqual(parseTaskActionInput('assign', { expectedVersion: 3, staffId }), { expectedVersion: 3, staffId });
  assert.deepEqual(parseTaskActionInput('rework', { expectedVersion: 4, reason: 'Please review the request' }), {
    expectedVersion: 4, reason: 'Please review the request',
  });
  assert.throws(() => parseTaskActionInput('start', { expectedVersion: 0 }), HousekeepingInputError);
  assert.throws(() => parseTaskActionInput('cancel', { expectedVersion: 1, reason: 'x' }), HousekeepingInputError);
  assert.throws(() => parseTaskActionInput('start', { expectedVersion: 1, actorStaffId: staffId }), HousekeepingInputError);
});

test('scheduling requires a real timezone-qualified timestamp and stores normalized UTC', () => {
  assert.deepEqual(parseTaskActionInput('schedule', { expectedVersion: 1, scheduledAt: '2026-10-04T10:30:00+03:00' }), {
    expectedVersion: 1, scheduledAt: '2026-10-04T07:30:00.000Z',
  });
  assert.throws(() => parseTaskActionInput('schedule', { expectedVersion: 1, scheduledAt: '2026-10-04T10:30:00' }), HousekeepingInputError);
});
