import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertAllowedFields, claimTransition, effectivePolicyStatus, pageValues, parseAmount, parseIsoDate, parsePercent } from '../src/modules/insurance/insurance-rules.mjs';

test('Insurance pagination is bounded and rejects invalid offsets', () => {
  assert.deepEqual(pageValues(new URLSearchParams('limit=500&offset=20&search=%20acme%20')), { limit: 100, offset: 20, search: 'acme' });
  assert.throws(() => pageValues(new URLSearchParams('offset=-2')));
});

test('client cannot set organization or actor, and unknown fields are rejected', () => {
  assert.throws(() => assertAllowedFields({ organization_id: 'spoof' }, ['name']));
  assert.throws(() => assertAllowedFields({ checkedBy: 'spoof' }, ['status']));
  assert.throws(() => assertAllowedFields({ status: 'paid' }, ['name']));
  assert.doesNotThrow(() => assertAllowedFields({ name: 'Provider' }, ['name']));
});

test('financial input stays in decimal strings without floating point arithmetic', () => {
  assert.equal(parseAmount('12345.6'), '12345.60');
  assert.equal(parseAmount('0.01'), '0.01');
  assert.throws(() => parseAmount(0.1));
  assert.throws(() => parseAmount('1.001'));
  assert.equal(parsePercent('99.5'), '99.50');
  assert.throws(() => parsePercent('100.01'));
});

test('policy dates are calendar-valid and effective status uses local policy dates', () => {
  assert.equal(parseIsoDate('2026-02-28', 'Start date'), '2026-02-28');
  assert.throws(() => parseIsoDate('2026-02-30', 'Start date'));
  assert.equal(effectivePolicyStatus('active', '2026-01-01', '2026-09-01', '2026-09-29'), 'expired');
  assert.equal(effectivePolicyStatus('active', '2026-10-01', null, '2026-09-29'), 'pending');
  assert.equal(effectivePolicyStatus('inactive', null, null, '2026-09-29'), 'inactive');
});

test('claim lifecycle only allows explicit state transitions', () => {
  assert.equal(claimTransition('draft', 'submit'), 'submitted');
  assert.equal(claimTransition('submitted', 'accept'), 'accepted');
  assert.equal(claimTransition('accepted', 'approve'), 'approved');
  assert.equal(claimTransition('submitted', 'reject'), 'rejected');
  assert.equal(claimTransition('draft', 'cancel'), 'cancelled');
  assert.throws(() => claimTransition('paid', 'approve'));
});

test('service serializes duplicate policies and claims and writes audit inside its transaction', () => {
  const source = fs.readFileSync(new URL('../src/modules/insurance/insurance.service.ts', import.meta.url), 'utf8');
  assert.equal((source.match(/pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/g) || []).length, 2, 'policy creation and claim creation both take advisory transaction locks');
  assert.match(source, /SELECT \* FROM hms\.claims WHERE organization_id=\$1 AND id=\$2 FOR UPDATE/, 'claim transitions lock the target row');
  assert.match(source, /return await transaction\(async \(client\) =>/, 'mutations use an explicit database transaction');
  assert.match(source, /await writeAuditEvent\(client,/, 'audit is written on the same transaction client as business mutations');
  assert.match(source, /patient_responsibility_amount=ci\.billed_amount-a\.approved/, 'partial claim approval derives the patient responsibility without changing Billing');
});
