import assert from 'node:assert/strict';
import test from 'node:test';

import { createEncounterSchema } from '../src/modules/encounters/encounter.validation.ts';
import { normalizeEncounterCreatePayload } from '../src/modules/encounters/encounter-form-payload.ts';

const encounter = {
  facilityId: '550e8400-e29b-41d4-a716-446655440000',
  patientId: '550e8400-e29b-41d4-a716-446655440001',
  encounterType: 'outpatient',
};

test('planned encounter form payload omits entered lifecycle timestamps', () => {
  const payload = normalizeEncounterCreatePayload({
    ...encounter,
    status: 'planned',
    startedAt: '2026-10-09T09:00:00.000Z',
    endedAt: '2026-10-09T10:00:00.000Z',
  });

  assert.equal(Object.hasOwn(payload, 'startedAt'), false);
  assert.equal(Object.hasOwn(payload, 'endedAt'), false);
  assert.equal(createEncounterSchema.safeParse(payload).success, true);
});

test('planned encounters reject lifecycle timestamps if submitted directly', () => {
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'planned' }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'planned', startedAt: null, endedAt: null }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'planned', startedAt: '2026-10-09T09:00:00.000Z' }).success, false);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'planned', endedAt: '2026-10-09T10:00:00.000Z' }).success, false);
});

test('in-progress encounters forbid endedAt but allow an omitted startedAt', () => {
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'in_progress' }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'in_progress', startedAt: '2026-10-09T09:00:00.000Z' }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'in_progress', endedAt: '2026-10-09T10:00:00.000Z' }).success, false);
});

test('completed encounters require ordered startedAt and endedAt timestamps', () => {
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'completed' }).success, false);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'completed', startedAt: '2026-10-09T09:00:00.000Z' }).success, false);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'completed', startedAt: '2026-10-09T09:00:00.000Z', endedAt: '2026-10-09T10:00:00.000Z' }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'completed', startedAt: '2026-10-09T10:00:00.000Z', endedAt: '2026-10-09T09:00:00.000Z' }).success, false);
});

test('cancelled encounters have no status-specific timestamp requirement', () => {
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'cancelled' }).success, true);
  assert.equal(createEncounterSchema.safeParse({ ...encounter, status: 'cancelled', endedAt: '2026-10-09T10:00:00.000Z' }).success, true);
});
