import assert from 'node:assert/strict';
import test from 'node:test';
import { createMedicationAdministrationSchema } from '../src/modules/medication-administrations/medication-administration.validation.ts';
import {
  mapMedicationAdministrationApiError,
  medicationAdministrationReasonPayload,
  validateMedicationAdministrationForm,
} from '../src/components/modules/nursing/medication-administration-form.ts';

const base = {
  patientId: 'a3000000-0000-4000-8000-000000000001',
  encounterId: 'a4000000-0000-4000-8000-000000000001',
  medicationId: 'a5000000-0000-4000-8000-000000000001',
  doseQuantity: 1,
};

const formBase = {
  medicationRequestId: 'a6000000-0000-4000-8000-000000000001',
  scheduledAt: '2026-10-10T10:00',
  administeredAt: '2026-10-10T10:00',
  doseQuantity: '1',
  doseUnit: '',
  status: 'completed',
  reason: '',
  note: '',
};

test('administered form omits an empty or whitespace reason and passes API validation', () => {
  for (const value of ['', '   ', '\t  ']) {
    const reason = medicationAdministrationReasonPayload(value);
    assert.deepEqual(reason, {});
    assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status: 'completed', ...reason }).success, true);
  }
});

test('a populated reason remains present for administered status and the API rejects it', () => {
  const reason = medicationAdministrationReasonPayload('  synthetic reason  ');
  assert.deepEqual(reason, { notGivenReason: 'synthetic reason' });
  const parsed = createMedicationAdministrationSchema.safeParse({ ...base, status: 'completed', ...reason });
  assert.equal(parsed.success, false);
  assert.ok(parsed.error.issues.some((issue) => issue.path[0] === 'notGivenReason' && issue.message.includes('only be provided')));
});

test('partial does not require a reason, while held, refused, not-given, and cancelled require one', () => {
  assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status: 'partial' }).success, true);
  for (const status of ['held', 'refused', 'not_given', 'cancelled']) {
    assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status }).success, false, `${status} requires a reason`);
    assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status, ...medicationAdministrationReasonPayload('synthetic test reason') }).success, true, `${status} accepts a reason`);
  }
});

test('Administered requires a positive actual dose but does not require a dose unit', () => {
  const missing = validateMedicationAdministrationForm({ ...formBase, doseQuantity: '' });
  assert.equal(missing.doseQuantity, 'Record the administered dose.');
  assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, doseUnit: undefined, status: 'completed' }).success, true);

  const validWithoutUnit = validateMedicationAdministrationForm({ ...formBase, doseUnit: '' });
  assert.equal(validWithoutUnit.doseUnit, undefined);
  assert.equal(validWithoutUnit.doseQuantity, undefined);
  assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status: 'completed' }).success, true);
});

test('client reason requirements match API statuses and blank administered reasons remain omitted', () => {
  for (const status of ['held', 'refused', 'not_given', 'cancelled']) {
    const errors = validateMedicationAdministrationForm({ ...formBase, status, doseQuantity: '', reason: '  ' });
    assert.equal(errors.reason, 'A reason is required for a dose that was not administered.', `${status} requires a reason`);
    assert.equal(validateMedicationAdministrationForm({ ...formBase, status, doseQuantity: '', reason: 'synthetic reason' }).reason, undefined);
  }
  assert.equal(validateMedicationAdministrationForm({ ...formBase, status: 'partial', reason: '' }).reason, undefined);
  assert.equal(validateMedicationAdministrationForm({ ...formBase, status: 'completed', reason: '   ' }).reason, undefined);
  assert.deepEqual(medicationAdministrationReasonPayload('  \t '), {});
  assert.equal(createMedicationAdministrationSchema.safeParse({ ...base, status: 'completed', ...medicationAdministrationReasonPayload('  \t ') }).success, true);
});

test('API validation paths map to inline fields and unknown issues keep a general message', () => {
  const mapped = mapMedicationAdministrationApiError([
    { path: ['notGivenReason'], message: 'The reason is required.' },
    { path: ['unmapped'], message: 'A general server validation problem.' },
  ], 'The request failed.');
  assert.deepEqual(mapped, {
    fieldErrors: { reason: 'The reason is required.' },
    generalError: 'A general server validation problem.',
  });

  assert.deepEqual(mapMedicationAdministrationApiError([], 'The request failed.'), {
    fieldErrors: {},
    generalError: 'The request failed.',
  });
  assert.deepEqual(mapMedicationAdministrationApiError([{ path: ['unmapped'] }], 'The request failed.'), {
    fieldErrors: {},
    generalError: 'The request failed.',
  });
});
