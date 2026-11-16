import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canReassessDonor,
  evaluateIssue,
  expectedVersion,
  hashRequest,
  isUuid,
  parsePage,
  transitionRequest,
  transitionTransfusion,
  validateIdempotencyKey,
} from '../src/modules/blood-workflow/blood-workflow.rules.mjs';

test('request and donor lifecycle rules expose only supported decisions', () => {
  assert.deepEqual(transitionRequest('requested', 'approve'), { ok: true, status: 'approved' });
  assert.deepEqual(transitionRequest('approved', 'approve').ok, false);
  assert.equal(transitionRequest('partially_issued', 'cancel').status, 'cancelled');
  assert.equal(canReassessDonor('pending', 'eligible'), true);
  assert.equal(canReassessDonor('eligible', 'deferred'), true);
  assert.equal(canReassessDonor('eligible', 'eligible'), false);
});

test('transfusion lifecycle rejects invalid starts and protects terminal states', () => {
  assert.deepEqual(transitionTransfusion('ready', 'start'), { ok: true, status: 'in_progress', timestamp: 'started_at' });
  assert.equal(transitionTransfusion('ready', 'complete').ok, false);
  assert.equal(transitionTransfusion('in_progress', 'complete').status, 'completed');
  assert.equal(transitionTransfusion('in_progress', 'abort').status, 'aborted');
  assert.equal(transitionTransfusion('completed', 'abort').ok, false);
});

test('unit issue requires explicit release, reservation and current compatible crossmatch evidence', () => {
  const valid = {
    unitStatus: 'reserved', qualificationState: 'qualified', expiresAt: '2030-01-01T00:00:00Z',
    now: '2029-01-01T00:00:00Z', reservationStatus: 'active', requestStatus: 'approved',
    crossmatchStatus: 'finalized', compatible: true, crossmatchValidUntil: '2029-02-01T00:00:00Z',
  };
  assert.deepEqual(evaluateIssue(valid), { ok: true });
  assert.equal(evaluateIssue({ ...valid, reservationStatus: 'released' }).reason, 'active_reservation_required');
  assert.equal(evaluateIssue({ ...valid, crossmatchStatus: 'draft' }).reason, 'valid_explicit_compatible_crossmatch_required');
  assert.equal(evaluateIssue({ ...valid, compatible: false }).reason, 'valid_explicit_compatible_crossmatch_required');
  assert.equal(evaluateIssue({ ...valid, expiresAt: '2028-01-01T00:00:00Z' }).reason, 'unit_expired_or_missing_expiry');
  assert.equal(evaluateIssue({ ...valid, unitStatus: 'quarantined' }).reason, 'unit_unavailable');
  assert.equal(evaluateIssue({ ...valid, emergency: true, requestStatus: 'approved', reservationStatus: null, crossmatchStatus: null }).ok, true);
});

test('idempotency hashes are stable, distinguish changed requests, and validate keys', () => {
  assert.equal(hashRequest({ a: 1, b: { d: 4, c: 3 } }), hashRequest({ b: { c: 3, d: 4 }, a: 1 }));
  assert.notEqual(hashRequest({ action: 'release', expectedVersion: 2 }), hashRequest({ action: 'discard', expectedVersion: 2 }));
  assert.notEqual(hashRequest({ effectiveUntil: new Date('2030-01-01T00:00:00Z') }), hashRequest({ effectiveUntil: new Date('2030-01-02T00:00:00Z') }));
  assert.equal(validateIdempotencyKey('blood-key-0001'), true);
  assert.equal(validateIdempotencyKey('short'), false);
  assert.equal(validateIdempotencyKey('x'.repeat(201)), false);
});

test('shared input rules reject malformed identifiers and stale versions', () => {
  assert.equal(isUuid('bd000000-0000-4000-8000-000000000001'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(expectedVersion(3), 3);
  assert.throws(() => expectedVersion(0), /positive integer/);
  assert.throws(() => expectedVersion('3'), /positive integer/);
  assert.equal(parsePage('500', 25, 100), 100);
  assert.equal(parsePage('-1', 25, 100), 25);
});
