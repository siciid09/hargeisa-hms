import assert from 'node:assert/strict';
import test from 'node:test';
import { triageHistoryActionLabel } from '../src/components/modules/emergency-triage-history.ts';

test('triage history displays the action_type returned by the API', () => {
  const apiEntry = {
    id: 'history-entry',
    action_type: 'draft_created',
    occurred_at: '2026-10-28T17:00:00.000Z',
  };

  assert.equal(triageHistoryActionLabel(apiEntry), 'draft created');
});
