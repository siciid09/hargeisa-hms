// Blood donor message wording (backlog 2026-11-21 item 9). No database.
// Run: node --experimental-strip-types --test tests/blood-donor-messages.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { MESSAGE_MAX, ageInYears, appealText, bloodGroupLabel, recipientPhrase, thankYouText } from '../src/modules/blood-donor-messages/donor-message-text.ts';

const TODAY = new Date('2026-11-22T10:00:00Z');

test('age is counted in whole years and unknown or impossible dates give no age', () => {
  assert.equal(ageInYears('1992-11-22', TODAY), 34);
  assert.equal(ageInYears('1992-11-23', TODAY), 33);
  assert.equal(ageInYears(null, TODAY), null);
  assert.equal(ageInYears('2030-01-01', TODAY), null);
  assert.equal(ageInYears('not a date', TODAY), null);
});

test('the recipient is described only by age and sex (owner decision), else as "a patient"', () => {
  assert.equal(recipientPhrase(34, 'female'), 'a 34-year-old woman');
  assert.equal(recipientPhrase(6, 'male'), 'a 6-year-old boy');
  assert.equal(recipientPhrase(0, 'female'), 'a newborn baby girl');
  assert.equal(recipientPhrase(null, 'male'), 'a patient');
  assert.equal(recipientPhrase(40, 'unknown'), 'a patient');
});

test('thank-you and appeal texts fit the SMS limit and carry no patient name', () => {
  const thanks = thankYouText('Hargeisa Group Hospital', { age: 34, sex: 'female' });
  assert.equal(thanks, 'Thank you for donating blood at Hargeisa Group Hospital. Your donation has now been used to help a 34-year-old woman. With gratitude, the Blood Bank.');
  assert.ok(thanks.length <= MESSAGE_MAX);
  const appeal = appealText('Hargeisa Group Hospital', 'O', 'negative');
  assert.match(appeal, /blood type O−/);
  assert.ok(appeal.length <= MESSAGE_MAX);
  assert.equal(bloodGroupLabel('AB', 'positive'), 'AB+');
  assert.equal(bloodGroupLabel('A', null), 'A');
});
