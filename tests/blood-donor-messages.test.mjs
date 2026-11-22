// Blood donor message wording (backlog 2026-11-21 item 9). No database.
// Run: node --experimental-strip-types --test tests/blood-donor-messages.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import * as text from '../src/modules/blood-donor-messages/donor-message-text.ts';

test('the thank-you is the owner-approved text with no patient detail at all', () => {
  assert.equal(text.thankYouText(), 'Thank you. Your donated blood helped save a patient today.');
  assert.doesNotMatch(text.thankYouText(), /year|old|woman|man|girl|boy|male|female|\d/i);
  // The helpers that described the recipient are gone, so they cannot be reused by mistake.
  assert.equal('recipientPhrase' in text, false);
  assert.equal('ageInYears' in text, false);
});

test('appeal text fits the SMS limit and shows the blood group', () => {
  const appeal = text.appealText('Hargeisa Group Hospital', 'O', 'negative');
  assert.match(appeal, /blood type O−/);
  assert.ok(appeal.length <= text.MESSAGE_MAX);
  assert.equal(text.bloodGroupLabel('AB', 'positive'), 'AB+');
  assert.equal(text.bloodGroupLabel('A', null), 'A');
});
