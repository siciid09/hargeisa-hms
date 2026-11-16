import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSupportTerminal,
  nextSupportStatus,
  stableSupportRequestHash,
} from '../src/modules/support/support.rules.mjs';

test('Support lifecycle permits only explicit adjacent actions', () => {
  const allowed = [
    ['open', 'triage', 'triaged'],
    ['triaged', 'assign', 'assigned'],
    ['assigned', 'start', 'in_progress'],
    ['in_progress', 'wait', 'waiting'],
    ['waiting', 'resume', 'in_progress'],
    ['in_progress', 'resolve', 'resolved'],
    ['waiting', 'resolve', 'resolved'],
    ['resolved', 'close', 'closed'],
    ['open', 'cancel', 'cancelled'],
    ['triaged', 'cancel', 'cancelled'],
    ['assigned', 'cancel', 'cancelled'],
    ['assigned', 'reassign', 'assigned'],
    ['in_progress', 'reassign', 'in_progress'],
    ['waiting', 'reassign', 'waiting'],
  ];
  for (const [status, action, next] of allowed) assert.equal(nextSupportStatus(status, action), next);
  for (const [status, action] of [
    ['open', 'start'], ['open', 'resolve'], ['triaged', 'close'],
    ['resolved', 'resume'], ['closed', 'reopen'], ['cancelled', 'triage'],
    ['in_progress', 'cancel'],
  ]) assert.throws(() => nextSupportStatus(status, action));
});

test('closed and cancelled are terminal, resolved remains closable', () => {
  assert.equal(isSupportTerminal('closed'), true);
  assert.equal(isSupportTerminal('cancelled'), true);
  assert.equal(isSupportTerminal('resolved'), false);
});

test('idempotency hashes canonicalize object key order and distinguish payload changes', () => {
  assert.equal(stableSupportRequestHash({ title: 'Printer', priority: 'normal' }),
    stableSupportRequestHash({ priority: 'normal', title: 'Printer' }));
  assert.notEqual(stableSupportRequestHash({ title: 'Printer' }), stableSupportRequestHash({ title: 'Network' }));
});
