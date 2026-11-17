// Patient consent tests (no database): signer/witness rules, guardian reason, expiry,
// withdrawal (never edit/delete), tenant scope, permissions and audit.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/consents.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const WITNESS = 'b0000000-0000-4000-8000-0000000000f1';
const CONSENT = 'c4000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T10:00:00.000Z');
const auth = { userId: 'auth-me', organizationId: ORG };
const state = { witnessActive: true, row: null, raceLost: false, audits: [], permissions: [] };
const consentRow = (over = {}) => ({ id: CONSENT, patient_id: PATIENT, encounter_id: null, consent_type: 'surgery', status: 'granted', granted_by_name: 'TEST Parent',
  relationship_to_patient: 'parent', granted_at: '2026-11-16T09:00:00.000Z', expires_at: null, withdrawn_at: null, witness_staff_id: WITNESS, document_id: null, notes: null, metadata: {}, ...over });
const client = {
  async query(text, values) {
    if (/FROM hms\.patients WHERE id/.test(text)) return { rowCount: values[1] === ORG ? 1 : 0, rows: [{}] };
    if (/FROM hms\.staff\s+WHERE id/.test(text)) return { rows: state.witnessActive ? [{ name: 'TEST Witness' }] : [] };
    if (/INSERT INTO hms\.consents/.test(text)) return { rows: [consentRow({ consent_type: values[2], granted_by_name: values[3], relationship_to_patient: values[4], granted_at: values[5], expires_at: values[6], metadata: JSON.parse(values[9]) })] };
    if (/FOR UPDATE OF c/.test(text)) return { rows: state.row && values[1] === ORG ? [state.row] : [] };
    if (/UPDATE hms\.consents c SET status = 'withdrawn'/.test(text)) return { rows: state.raceLost ? [] : [{ ...state.row, status: 'withdrawn', withdrawn_at: values[1], metadata: JSON.parse(values[2]) }] };
    if (/FROM hms\.consents c JOIN hms\.patients p/.test(text)) return { rows: [consentRow(), consentRow({ id: 'c2', status: 'granted', expires_at: '2026-11-01T00:00:00.000Z' })] };
    throw new Error(`unexpected SQL ${text.slice(0, 60)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => 's1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { requirePermission: async (_r, code) => { state.permissions.push(code); return auth; }, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) },
});
const consents = await import('../src/modules/consents/consents.ts');
const valid = { consentType: 'surgery', signedByName: 'TEST Patient', signerRelationship: 'self', witnessStaffId: WITNESS };
const reset = (row = null) => Object.assign(state, { witnessActive: true, row, raceLost: false, audits: [], permissions: [] });

test('patient-signed consent with a witness is recorded and audited', async () => {
  reset();
  const consent = await consents.recordConsent(auth, PATIENT, valid, NOW);
  assert.deepEqual([consent.status, consent.signedByPatient, consent.witnessName, consent.grantedAt], ['granted', true, 'TEST Witness', NOW.toISOString()]);
  assert.equal(state.audits[0].action, 'consent.record');
});

test('a guardian must say why the patient did not sign', async () => {
  reset();
  await assert.rejects(consents.recordConsent(auth, PATIENT, { ...valid, signerRelationship: 'parent' }, NOW), (e) => e.statusCode === 400 && /guardian/.test(e.message));
  const ok = await consents.recordConsent(auth, PATIENT, { ...valid, signerRelationship: 'parent', signedByName: 'TEST Parent', signerCapacityNote: 'TEST- patient is 9 years old' }, NOW);
  assert.equal(ok.signedByPatient, false);
  assert.equal(ok.signerCapacityNote, 'TEST- patient is 9 years old');
});

test('witness is required and must be active staff; bad times and other organizations are refused', async () => {
  reset();
  const { witnessStaffId, ...noWitness } = valid; void witnessStaffId;
  await assert.rejects(consents.recordConsent(auth, PATIENT, noWitness, NOW), (e) => e.statusCode === 400);
  state.witnessActive = false;
  await assert.rejects(consents.recordConsent(auth, PATIENT, valid, NOW), (e) => e.statusCode === 400 && /witness/.test(e.message));
  reset();
  await assert.rejects(consents.recordConsent(auth, PATIENT, { ...valid, grantedAt: '2027-01-01T00:00:00.000Z' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(consents.recordConsent(auth, PATIENT, { ...valid, grantedAt: '2026-11-17T09:00:00.000Z', expiresAt: '2026-11-17T08:00:00.000Z' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(consents.recordConsent(auth, PATIENT, { ...valid, consentType: 'everything' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(consents.recordConsent({ ...auth, organizationId: 'a1000000-0000-4000-8000-0000000000b2' }, PATIENT, valid, NOW), (e) => e.statusCode === 404);
  assert.equal(state.audits.length, 0);
});

test('effective status: withdrawn beats expired beats granted', async () => {
  assert.equal(consents.effectiveConsentStatus({ status: 'granted', withdrawn_at: null, expires_at: null }, NOW), 'granted');
  assert.equal(consents.effectiveConsentStatus({ status: 'granted', withdrawn_at: null, expires_at: '2026-11-01T00:00:00Z' }, NOW), 'expired');
  assert.equal(consents.effectiveConsentStatus({ status: 'withdrawn', withdrawn_at: '2026-11-01T00:00:00Z', expires_at: '2026-10-01T00:00:00Z' }, NOW), 'withdrawn');
  reset();
  const list = await consents.listConsents(ORG, PATIENT, NOW);
  assert.deepEqual(list.map((c) => c.status), ['granted', 'expired']);
});

test('withdrawal needs a reason, keeps the record, refuses repeats and concurrent changes', async () => {
  reset(consentRow());
  await assert.rejects(consents.withdrawConsent(auth, CONSENT, {}, NOW), (e) => e.statusCode === 400);
  const withdrawn = await consents.withdrawConsent(auth, CONSENT, { reason: 'TEST- patient changed mind' }, NOW);
  assert.deepEqual([withdrawn.status, withdrawn.withdrawalReason], ['withdrawn', 'TEST- patient changed mind']);
  assert.equal(state.audits[0].action, 'consent.withdraw');
  reset(consentRow({ status: 'withdrawn', withdrawn_at: NOW.toISOString() }));
  await assert.rejects(consents.withdrawConsent(auth, CONSENT, { reason: 'again' }, NOW), (e) => e.statusCode === 409);
  reset(consentRow()); state.raceLost = true;
  await assert.rejects(consents.withdrawConsent(auth, CONSENT, { reason: 'TEST- race' }, NOW), (e) => e.statusCode === 409 && /someone else/.test(e.message));
});

test('handlers use read / create / withdraw permissions; the module never updates content or deletes', async () => {
  reset(consentRow());
  const req = (body) => ({ headers: new Headers(), text: async () => JSON.stringify(body ?? {}) });
  await consents.listConsentsHandler(req(), { patientId: PATIENT });
  await consents.recordConsentHandler(req(valid), { patientId: PATIENT });
  await consents.withdrawConsentHandler(req({ reason: 'TEST- reason' }), { consentId: CONSENT, action: 'withdraw' });
  assert.deepEqual(state.permissions, ['consents.read', 'consents.create', 'consents.withdraw']);
  assert.equal((await consents.withdrawConsentHandler(req({}), { consentId: CONSENT, action: 'edit' })).status, 404);
  const source = await readFile('src/modules/consents/consents.ts', 'utf8');
  assert.doesNotMatch(source, /DELETE FROM/);
  assert.equal((source.match(/UPDATE hms\.consents/g) ?? []).length, 1, 'the only update is the withdrawal');
});
