import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isAssignableWorkOrder,
  isTerminalWorkOrder,
  resolveAssetTransition,
  resolveWorkOrderTransition,
  stableRequestHash,
} from '../src/modules/equipment-maintenance/equipment-maintenance.rules.mjs';

test('legacy equipment requires an explicit reconciliation and is not inferred in service', () => {
  assert.equal(resolveAssetTransition('legacy_review', 'reconcile', { targetStatus: 'registered', reason: 'Reviewed locally' }), 'registered');
  assert.throws(() => resolveAssetTransition('legacy_review', 'reconcile', { targetStatus: 'in_service', reason: 'Reviewed locally' }), /INVALID_RECONCILIATION_TARGET/);
  assert.throws(() => resolveAssetTransition('in_service', 'reconcile', { targetStatus: 'registered' }), /INVALID_EQUIPMENT_TRANSITION/);
});

test('equipment return to service requires verification and descriptive evidence', () => {
  assert.throws(() => resolveAssetTransition('return_review', 'return_to_service', { evidence: 'recorded' }), /VERIFIED_WORK_REQUIRED/);
  assert.throws(() => resolveAssetTransition('commissioning', 'activate', {}), /EQUIPMENT_EVIDENCE_REQUIRED/);
  assert.equal(resolveAssetTransition('return_review', 'return_to_service', { evidence: 'Verified record', hasVerifiedWork: true }), 'in_service');
});

test('maintenance actions follow explicit workflow and require action evidence where defined', () => {
  assert.equal(resolveWorkOrderTransition('triaged', 'authorize', { reason: 'Approved' }).status, 'authorized');
  assert.throws(() => resolveWorkOrderTransition('reported', 'authorize', { reason: 'Approved' }), /INVALID_WORK_ORDER_TRANSITION/);
  assert.throws(() => resolveWorkOrderTransition('work_completed', 'verify', {}), /VERIFICATION_EVIDENCE_REQUIRED/);
  assert.throws(() => resolveWorkOrderTransition('work_completed', 'verify', { evidence: 'Observed operation' }), /VERIFICATION_DECISION_REQUIRED/);
  assert.equal(resolveWorkOrderTransition('work_completed', 'verify', { evidence: 'Observed operation', decision: 'verified' }).status, 'verified');
  assert.throws(() => resolveWorkOrderTransition('work_completed', 'verify', { evidence: 'Observed operation', decision: 'returned_for_rework' }), /VERIFICATION_REASON_REQUIRED/);
  assert.equal(resolveWorkOrderTransition('work_completed', 'verify', { evidence: 'Observed operation', decision: 'returned_for_rework', reason: 'Fault persists' }).status, 'returned_for_rework');
  assert.equal(resolveWorkOrderTransition('returned_for_rework', 'rework', { reason: 'Assigned repair' }).status, 'in_progress');
  assert.equal(resolveWorkOrderTransition('in_progress', 'complete', { workPerformed: 'Recorded work' }).status, 'work_completed');
  assert.throws(() => resolveWorkOrderTransition('verified', 'rework', { reason: 'Repair' }), /INVALID_WORK_ORDER_TRANSITION/);
  assert.equal(isTerminalWorkOrder('closed'), true);
  assert.equal(isTerminalWorkOrder('work_completed'), false);
});

test('technician assignment is available only before execution or for an explicitly returned rework order', () => {
  for (const status of ['reported', 'triaged', 'authorized', 'scheduled', 'returned_for_rework']) assert.equal(isAssignableWorkOrder(status), true);
  for (const status of ['in_progress', 'work_completed', 'verified', 'closed', 'cancelled']) assert.equal(isAssignableWorkOrder(status), false);
});

test('request hashes are independent of object key order', () => {
  assert.equal(stableRequestHash({ assetId: 'a', details: { b: 1, a: 2 } }), stableRequestHash({ details: { a: 2, b: 1 }, assetId: 'a' }));
});
