import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canPerformPatientTransferTransition,
  patientTransferTransitionPermission,
} from '../src/modules/patient-transfers/patient-transfer-action-permission.ts';

test('accept uses the dedicated permission rather than generic transfer update', () => {
  assert.equal(patientTransferTransitionPermission('accepted'), 'patient_transfers.accept');
  assert.equal(canPerformPatientTransferTransition('accepted', new Set(['patient_transfers.accept'])), true);
  assert.equal(canPerformPatientTransferTransition('accepted', new Set(['patient_transfers.update'])), false);
});

test('other transfer transitions retain their dedicated or update permissions', () => {
  assert.equal(patientTransferTransitionPermission('completed'), 'patient_transfers.complete');
  assert.equal(patientTransferTransitionPermission('cancelled'), 'patient_transfers.cancel');
  assert.equal(patientTransferTransitionPermission('departed'), 'patient_transfers.update');
  assert.equal(patientTransferTransitionPermission('arrived'), 'patient_transfers.update');
});
