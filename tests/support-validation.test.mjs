import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseCreateSupportTicketInput,
  parseListSupportTicketsInput,
  parseSupportActionInput,
  parseSupportIdempotencyKey,
} from '../src/modules/support/support.validation.ts';

const facilityId = '00000000-0000-4000-8000-000000000001';
const baseTicket = {
  category: 'it_support',
  priority: 'normal',
  title: 'Cannot sign in',
  description: 'The sign-in page returns an error after valid credentials.',
};

test('create validation accepts bounded internal support data and rejects actor/tenant identity fields', () => {
  const input = parseCreateSupportTicketInput({ ...baseTicket, facilityId });
  assert.equal(input.facilityId, facilityId);
  assert.equal(input.priority, 'normal');
  assert.throws(() => parseCreateSupportTicketInput({ ...baseTicket, organizationId: facilityId }));
  assert.throws(() => parseCreateSupportTicketInput({ ...baseTicket, requesterUserId: facilityId }));
  assert.throws(() => parseCreateSupportTicketInput({ ...baseTicket, category: 'patient_safety' }));
  assert.throws(() => parseCreateSupportTicketInput({ ...baseTicket, title: 'x'.repeat(181) }));
});

test('list filters constrain identifiers, vocabulary, and page size', () => {
  assert.deepEqual(parseListSupportTicketsInput({ status: 'waiting', limit: '25' }).limit, 25);
  assert.throws(() => parseListSupportTicketsInput({ facilityId: 'not-a-uuid' }));
  assert.throws(() => parseListSupportTicketsInput({ status: 'reopened' }));
  assert.throws(() => parseListSupportTicketsInput({ limit: 500 }));
});

test('actions require expected version and action-specific data', () => {
  assert.deepEqual(parseSupportActionInput('triage', { expectedVersion: 1 }).expectedVersion, 1);
  assert.throws(() => parseSupportActionInput('triage', { expectedVersion: 1, status: 'closed' }));
  assert.throws(() => parseSupportActionInput('wait', { expectedVersion: 2 }));
  assert.throws(() => parseSupportActionInput('cancel', { expectedVersion: 2, reason: 'x' }));
  assert.throws(() => parseSupportActionInput('resolve', { expectedVersion: 2, resolutionSummary: '' }));
  assert.throws(() => parseSupportActionInput('assign', { expectedVersion: 1, staffId: 'bad' }));
});

test('idempotency keys are mandatory and bounded', () => {
  assert.equal(parseSupportIdempotencyKey('support-key-1'), 'support-key-1');
  for (const key of [null, '', 'short', ' padded ', 'x'.repeat(201)]) {
    assert.throws(() => parseSupportIdempotencyKey(key));
  }
});
