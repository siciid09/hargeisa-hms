// Surgical pathway tests (no database): WHO checklist validation, lifecycle, consent gate,
// theatre double-booking, request status sync, permissions and audit.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/surgery.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const SESSION = 'c5000000-0000-4000-8000-000000000001';
const REQUEST = 'c6000000-0000-4000-8000-000000000001';
const THEATRE = 'c7000000-0000-4000-8000-000000000001';
const STAFF = 'b0000000-0000-4000-8000-0000000000f1';
const NOW = new Date('2026-11-17T08:00:00.000Z');
const auth = { userId: 'auth-me', organizationId: ORG };

const state = { session: null, request: null, consent: true, clash: false, sql: [], audits: [], permissions: [] };
const client = {
  async query(text, values) {
    state.sql.push({ text, values });
    if (/FROM hms\.operating_theatre_sessions ots JOIN hms\.facilities f/.test(text) && /FOR UPDATE OF ots/.test(text)) return { rows: state.session ? [{ ...state.session }] : [] };
    if (/FROM hms\.consents WHERE patient_id/.test(text)) return { rowCount: state.consent ? 1 : 0, rows: state.consent ? [{}] : [] };
    if (/UPDATE hms\.operating_theatre_sessions SET status/.test(text)) return { rows: state.session && state.session.status === values[1] ? [{ id: SESSION, status: values[2] }] : [] };
    if (/UPDATE hms\.service_requests/.test(text)) return { rowCount: 1, rows: [] };
    if (/pg_advisory_xact_lock/.test(text)) return { rows: [] };
    if (/count\(\*\) \+ 1 AS n/.test(text)) return { rows: [{ n: '4' }] };
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: [{ id: STAFF }] };
    if (/INSERT INTO hms\.surgery_postop_recoveries/.test(text)) return { rows: [{ id: 'rec-1' }] };
    if (/UPDATE hms\.surgery_postop_recoveries/.test(text)) return { rowCount: 1, rows: [] };
    if (/FROM hms\.service_requests sr JOIN hms\.facilities f/.test(text) && /FOR UPDATE OF sr/.test(text)) return { rows: state.request ? [{ ...state.request }] : [] };
    if (/FROM hms\.locations WHERE id/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/FROM hms\.staff WHERE id/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/FROM hms\.staff s JOIN hms\.user_roles ur/.test(text) && /s\.id = \$2/.test(text)) { state.roleChecks.push(values[2]); return { rowCount: state.wrongRole ? 0 : 1, rows: state.wrongRole ? [] : [{}] }; }
    if (/FROM hms\.staff s JOIN hms\.user_roles ur/.test(text)) return { rows: [] };
    if (/tstzrange/.test(text)) return { rows: state.clash ? [{ session_number: 'OT-2026-00001' }] : [] };
    if (/INSERT INTO hms\.operating_theatre_sessions/.test(text)) return { rows: [{ id: SESSION, session_number: values[5] }] };
    throw new Error(`unexpected SQL: ${text.slice(0, 80)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => STAFF },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { requirePermission: async (_r, code) => { state.permissions.push(code); return auth; }, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) },
});
const wf = await import('../src/modules/surgery/surgery.workflow.ts');
const surgery = await import('../src/modules/surgery/surgery.ts');
const reset = (status = 'scheduled') => Object.assign(state, { roleChecks: [], wrongRole: false,
  session: { id: SESSION, facility_id: 'f1', patient_id: 'p1', encounter_id: 'e1', surgery_request_id: REQUEST, status, procedure_name: 'TEST- appendicectomy', metadata: { whoChecklist: {}, history: [] } },
  request: { id: REQUEST, facility_id: 'f1', patient_id: 'p1', encounter_id: 'e1', status: 'requested', service_name: 'TEST- appendicectomy', priority: 'urgent', performer_department_id: null },
  consent: true, clash: false, sql: [], audits: [], permissions: [] });

const signIn = { identityConfirmed: true, siteMarked: 'yes', anaesthesiaSafetyCheck: true, pulseOximeter: true, knownAllergy: 'no', difficultAirway: 'no', bloodLossRisk: 'yes', bloodLossRiskPlan: 'TEST- 2 units crossmatched' };
const timeOut = { teamIntroduced: true, patientSiteProcedureConfirmed: true, antibioticProphylaxis: 'yes', criticalEventsReviewed: true, imagingDisplayed: 'not_applicable' };
const signOut = { procedureRecorded: 'TEST- laparoscopic appendicectomy', countsCorrect: true, specimenLabelled: 'yes', equipmentProblems: 'none', recoveryConcernsReviewed: true };

test('WHO checklist: every item required, risks need a plan', () => {
  assert.deepEqual(wf.validateChecklist('sign_in', signIn), []);
  assert.deepEqual(wf.validateChecklist('time_out', timeOut), []);
  assert.deepEqual(wf.validateChecklist('sign_out', signOut), []);
  assert.match(wf.validateChecklist('sign_in', { ...signIn, bloodLossRiskPlan: '' })[0], /plan/);
  assert.match(wf.validateChecklist('sign_in', { ...signIn, pulseOximeter: false })[0], /confirmed/);
  assert.match(wf.validateChecklist('sign_out', { ...signOut, countsCorrect: undefined })[0], /counts/i);
  assert.equal(wf.validateChecklist('time_out', {}).length, 5);
  assert.deepEqual(Object.keys(wf.pickChecklistAnswers('sign_in', { ...signIn, injected: 'x' })).includes('injected'), false);
});

test('lifecycle order is enforced', () => {
  assert.deepEqual(wf.availableSessionActions('scheduled'), ['sign_in', 'cancel']);
  assert.deepEqual(wf.availableSessionActions('signed_in'), ['time_out', 'cancel']);
  assert.deepEqual(wf.availableSessionActions('in_surgery'), ['sign_out']);
  assert.deepEqual(wf.availableSessionActions('signed_out'), ['start_recovery']);
  assert.deepEqual(wf.availableSessionActions('in_recovery'), ['discharge_recovery']);
  assert.deepEqual(wf.availableSessionActions('recovered'), []);
});

test('sign in needs a valid surgical consent and a complete checklist', async () => {
  reset(); state.consent = false;
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'sign_in', { answers: signIn }, NOW), (e) => e.statusCode === 400 && /consent/i.test(e.message));
  reset();
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'sign_in', { answers: { ...signIn, identityConfirmed: false } }, NOW), (e) => e.statusCode === 400 && /Sign in is incomplete/.test(e.message));
  const result = await surgery.actOnSession(auth, SESSION, 'sign_in', { answers: signIn }, NOW);
  assert.equal(result.status, 'signed_in');
  assert.equal(state.audits[0].action, 'surgery.sign_in');
});

test('time out starts the operation and moves the request to in progress; sign out records end and procedure', async () => {
  reset('signed_in');
  await surgery.actOnSession(auth, SESSION, 'time_out', { answers: timeOut }, NOW);
  const update = state.sql.find((s) => /UPDATE hms\.operating_theatre_sessions SET status/.test(s.text));
  assert.match(update.text, /actual_start_at = \$4/);
  assert.ok(state.sql.some((s) => /UPDATE hms\.service_requests SET status = 'in_progress'/.test(s.text)));
  reset('in_surgery');
  await surgery.actOnSession(auth, SESSION, 'sign_out', { answers: signOut }, NOW);
  const out = state.sql.find((s) => /UPDATE hms\.operating_theatre_sessions SET status/.test(s.text));
  assert.match(out.text, /actual_end_at = \$4, procedure_name = \$5/);
  assert.equal(out.values[4], 'TEST- laparoscopic appendicectomy');
});

test('recovery admission creates a recovery record; discharge needs criteria and completes the request', async () => {
  reset('signed_out');
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'start_recovery', { airwayStatus: 'patent' }, NOW), (e) => e.statusCode === 400);
  const admitted = await surgery.actOnSession(auth, SESSION, 'start_recovery', { airwayStatus: 'patent', consciousnessLevel: 'rousable', painScore: 3 }, NOW);
  assert.equal(admitted.recoveryId, 'rec-1');
  assert.ok(state.sql.some((s) => /INSERT INTO hms\.surgery_postop_recoveries/.test(s.text) && s.values[4] === 'REC-2026-00004'));
  reset('in_recovery');
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'discharge_recovery', {}, NOW), (e) => e.statusCode === 400);
  const discharged = await surgery.actOnSession(auth, SESSION, 'discharge_recovery', { dischargeCriteria: 'TEST- Aldrete 10' }, NOW);
  assert.equal(discharged.status, 'recovered');
  assert.ok(state.sql.some((s) => /UPDATE hms\.service_requests SET status = 'completed'/.test(s.text)));
});

test('out-of-order steps, missing reasons and concurrent changes are refused', async () => {
  reset('scheduled');
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'time_out', { answers: timeOut }, NOW), (e) => e.statusCode === 409);
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'cancel', {}, NOW), (e) => e.statusCode === 400);
  const cancelled = await surgery.actOnSession(auth, SESSION, 'cancel', { reason: 'TEST- patient unfit' }, NOW);
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(state.sql.some((s) => /status = 'cancelled', cancelled_at/.test(s.text) && s.values[2] === 'TEST- patient unfit'));
  reset('in_surgery');
  await assert.rejects(surgery.actOnSession(auth, SESSION, 'cancel', { reason: 'too late' }, NOW), (e) => e.statusCode === 409, 'cannot cancel once surgery started');
});

test('scheduling: requested only, no theatre double-booking, end after start', async () => {
  reset();
  const body = { theatreLocationId: THEATRE, scheduledStartAt: '2026-11-18T08:00:00.000Z', scheduledEndAt: '2026-11-18T09:30:00.000Z', leadSurgeonStaffId: STAFF, anesthetistStaffId: STAFF };
  const booked = await surgery.scheduleSurgery(auth, REQUEST, body, NOW);
  assert.equal(booked.sessionNumber, 'OT-2026-00004');
  assert.ok(state.sql.some((s) => /UPDATE hms\.service_requests SET status = 'scheduled'/.test(s.text)));
  reset(); state.clash = true;
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, body, NOW), (e) => e.statusCode === 409 && /already booked/.test(e.message));
  reset(); state.request.status = 'scheduled';
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, body, NOW), (e) => e.statusCode === 409);
  reset();
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, { ...body, scheduledEndAt: body.scheduledStartAt }, NOW), (e) => e.statusCode === 400);
  // Note 109: a time that has already passed is refused.
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, body, new Date('2026-11-18T10:00:00.000Z')), (e) => e.statusCode === 400 && /has passed/.test(e.message));
  reset(); state.request.encounter_id = null;
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, body, NOW), (e) => e.statusCode === 400 && /encounter/.test(e.message));
  // Note 63 (owner decision 2026-12-01): surgeon or obstetrician, anaesthetist; anyone else is refused.
  reset();
  await surgery.scheduleSurgery(auth, REQUEST, body, NOW);
  assert.deepEqual(state.roleChecks, [['surgeon', 'obstetrician'], ['anaesthetist']]);
  reset(); state.wrongRole = true;
  await assert.rejects(surgery.scheduleSurgery(auth, REQUEST, body, NOW), (e) => e.statusCode === 400 && /role surgeon or obstetrician/.test(e.message));
});

test('handlers require the step permission', async () => {
  const req = (body) => ({ headers: new Headers(), nextUrl: new URL('http://localhost/x'), text: async () => JSON.stringify(body ?? {}) });
  for (const [action, status, code, body] of [['sign_in', 'scheduled', 'surgery.checklist', { answers: signIn }], ['start_recovery', 'signed_out', 'surgery.recovery', { airwayStatus: 'patent', consciousnessLevel: 'alert' }],
    ['cancel', 'scheduled', 'surgery.cancel', { reason: 'TEST- reason' }]]) {
    reset(status);
    const response = await surgery.sessionActionHandler(req(body), { sessionId: SESSION, action });
    assert.equal(response.status, 200, action);
    assert.deepEqual(state.permissions, [code], action);
  }
  reset();
  assert.equal((await surgery.sessionActionHandler(req({}), { sessionId: SESSION, action: 'skip_checklist' })).status, 404);
});
