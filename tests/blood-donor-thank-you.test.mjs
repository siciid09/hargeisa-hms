// Automatic donor thank-you when a transfusion completes (backlog 2026-11-21 item 9). No database.
// Run: node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/blood-donor-thank-you.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: async () => ({ rows: [] }), transaction: async (fn) => fn({}) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), { namedExports: { writeAuditEvent: async () => {} } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: { requirePermission: async () => ({}) } });
const { queueThankYouForTransfusion } = await import('../src/modules/blood-donor-messages/blood-donor-messages.ts');

function client(donorRow, { duplicate = false } = {}) {
  const calls = [];
  return { calls, async query(text, values) {
    calls.push([text, values]);
    if (/FROM hms\.blood_transfusions t/.test(text)) return { rows: donorRow ? [donorRow] : [] };
    if (/FROM hms\.organizations/.test(text)) return { rows: [{ name: 'Hargeisa Group Hospital' }] };
    if (/INSERT INTO hms\.blood_donor_messages/.test(text)) return { rows: duplicate ? [] : [{ id: 'm1' }] };
    throw new Error(`unexpected SQL ${text.slice(0, 60)}`);
  } };
}
const input = { organizationId: 'org', facilityId: 'fac', transfusionId: 'tx', createdByUserId: 'user' };

test('a consenting donor gets one thank-you with no patient detail, and no patient data is read', async () => {
  const db = client({ unit_id: 'unit-1', donor_id: 'donor-1', phone: '+252 63 400 2222', date_of_birth: '1992-01-15', sex_at_birth: 'female' });
  assert.equal(await queueThankYouForTransfusion(db, input), 'm1');
  const [sql, values] = db.calls.find(([text]) => /INSERT INTO hms\.blood_donor_messages/.test(text));
  assert.match(sql, /ON CONFLICT \(donor_id, related_unit_id\) WHERE message_type = 'thank_you' DO NOTHING/);
  assert.equal(values[4], 'Thank you. Your donated blood helped save a patient today.');
  assert.doesNotMatch(db.calls[0][0], /hms\.patients|date_of_birth|sex_at_birth/);
  assert.equal(values[5], 'unit-1');
  // The consent rule is part of the lookup itself.
  assert.match(db.calls[0][0], /d\.contact_consent/);
});

test('no consent, no donor link, or an existing thank-you: nothing new is queued', async () => {
  assert.equal(await queueThankYouForTransfusion(client(null), input), null);
  const dup = client({ unit_id: 'unit-1', donor_id: 'donor-1', phone: '+252 63 400 2222', date_of_birth: null, sex_at_birth: null }, { duplicate: true });
  assert.equal(await queueThankYouForTransfusion(dup, input), null);
  const [, values] = dup.calls.find(([text]) => /INSERT INTO/.test(text));
  assert.equal(values[4], 'Thank you. Your donated blood helped save a patient today.');
});
