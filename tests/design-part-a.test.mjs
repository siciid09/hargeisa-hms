import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMrn } from '../src/lib/mrn.ts';
import { shortNumber } from '../src/lib/short-number.ts';
import { statusTone } from '../src/lib/status-tone.ts';

test('MRN is shown once', () => {
  assert.equal(formatMrn('MRN-000972'), 'MRN-000972');
  assert.equal(formatMrn('000972'), 'MRN 000972');
  assert.equal(formatMrn(null), 'MRN —');
});

test('old long numbers are shown short', () => {
  assert.equal(shortNumber('TEST-TRF-20261117064637-1'), 'TRF-2026-064637');
  assert.equal(shortNumber('TRF-2026-00001'), 'TRF-2026-00001');
});

test('one colour per status', () => {
  assert.equal(statusTone('in_transit'), 'info');
  assert.equal(statusTone('Not paid'), 'warn');
  assert.equal(statusTone('discharged'), 'neutral');
});
