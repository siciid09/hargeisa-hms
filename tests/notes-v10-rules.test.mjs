// Day 3 notes 112, 120 and 134 (owner 2026-12-07): real words, Somaliland phones, app times inside working hours.
import assert from 'node:assert/strict';
import test from 'node:test';
import { realTextProblem } from '../src/lib/real-text.ts';
import { isValidLocalPhone, localPhoneDigits } from '../src/lib/somaliland.ts';
import { insideWorkingHours } from '../src/modules/appointments/app-requests.ts';

test('note 112/120: junk text is refused, real words pass', () => {
  for (const junk of ['bkbkj', 'm mn', 'bmn', 'aaaa', 'sgfsdfgh', '  ', 'x']) assert.ok(realTextProblem(junk, 'Reason', 3), junk);
  for (const ok of ['TEST- specialist review', 'Jigjiga Yar, near the market', 'Emergency department', 'Chest pain']) assert.equal(realTextProblem(ok, 'Reason', 5), null, ok);
});

test('note 112: Somaliland phone numbers', () => {
  assert.equal(isValidLocalPhone(localPhoneDigits('6786768')), false);
  assert.equal(isValidLocalPhone(localPhoneDigits('63 412 3456')), true);
  assert.equal(isValidLocalPhone(localPhoneDigits('+252 634001234')), true);
  assert.equal(isValidLocalPhone(localPhoneDigits('90 123 4567')), true);
  assert.equal(isValidLocalPhone(localPhoneDigits('2 523456')), true); // landline
  assert.equal(isValidLocalPhone(localPhoneDigits('123456789')), false);
});

const at = (local) => new Date(`${local}+03:00`);
test('note 134: patients are offered only times inside working hours', () => {
  assert.equal(insideWorkingHours(at('2026-12-10T00:15:00'), at('2026-12-10T00:30:00')), false); // night
  assert.equal(insideWorkingHours(at('2026-12-10T09:00:00'), at('2026-12-10T09:15:00')), true);
  assert.equal(insideWorkingHours(at('2026-12-10T16:45:00'), at('2026-12-10T17:15:00')), false); // ends after 17:00
  assert.equal(insideWorkingHours(at('2026-12-11T09:00:00'), at('2026-12-11T09:15:00')), false); // Friday
});
