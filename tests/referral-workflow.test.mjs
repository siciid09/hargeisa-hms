// Referral lifecycle tests (no database): pure workflow rules, the transition service with a
// fake transaction client, and controller guards/permission mapping with mocked auth.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/referral-workflow.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';

const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const AUTH_USER = 'b0000000-0000-4000-8000-000000000001';
const REFERRAL = 'c0000000-0000-4000-8000-000000000001';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T08:30:00.000Z');

// ---- fakes -------------------------------------------------------------------------------
const state = { row: null, applyReturnsNull: false, audits: [], applied: [], permissions: [] };
const baseRow = () => ({
  id: REFERRAL, patient_id: PATIENT, encounter_id: null, service_request_id: null, referral_type: 'specialist',
  from_department_id: null, to_department_id: null, to_organization_name: null, referred_by_staff_id: null,
  reason: 'Cardiology review', priority: 'routine', status: 'requested', referred_at: '2026-11-16T10:00:00.000Z',
  accepted_at: null, completed_at: null, notes: null,
});
const fakeClient = {
  async query(text, values) {
    if (/FOR UPDATE OF r/.test(text)) {
      return { rows: state.row && values[0] === REFERRAL && values[1] === ORG ? [{ ...state.row }] : [] };
    }
    if (/UPDATE hms\.referrals/.test(text)) {
      state.applied.push(values);
      if (state.applyReturnsNull || state.row.status !== values[1]) return { rows: [] };
      state.row = {
        ...state.row, status: values[2],
        accepted_at: values[3] ?? state.row.accepted_at, completed_at: values[4] ?? state.row.completed_at, notes: values[5],
      };
      return { rows: [{ ...state.row }] };
    }
    throw new Error(`Unexpected query: ${text.slice(0, 60)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: { query: async () => ({ rows: [] }), transaction: async (fn) => fn(fakeClient), pool: {} },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: {
    writeAuditEvent: async (_client, event) => { state.audits.push(event); },
    recordAuditEvent: async () => {}, resolveActorStaffId: async () => null,
  },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code) => { state.permissions.push(code); return { userId: AUTH_USER, organizationId: ORG }; },
    requireAnyPermission: async () => ({ userId: AUTH_USER, organizationId: ORG }),
  },
});

const workflow = await import('../src/modules/referrals/referral.workflow.ts');
const service = await import('../src/modules/referrals/referral.service.ts');
const controller = await import('../src/modules/referrals/referral.controller.ts');

const reset = (status = 'requested') => {
  state.row = { ...baseRow(), status };
  state.applyReturnsNull = false;
  state.audits = []; state.applied = []; state.permissions = [];
};
const request = (body, method = 'POST') => ({
  method,
  headers: new Headers(),
  nextUrl: new URL('http://localhost/api/v1/referrals'),
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
  json: async () => body,
});

// ---- pure rules --------------------------------------------------------------------------
test('allowed actions follow requested -> accepted -> completed with decline and cancel', () => {
  assert.deepEqual(workflow.availableReferralActions('requested'), ['accept', 'decline', 'cancel']);
  assert.deepEqual(workflow.availableReferralActions('accepted'), ['complete', 'cancel']);
  for (const closed of ['declined', 'completed', 'cancelled', 'unknown']) {
    assert.deepEqual(workflow.availableReferralActions(closed), [], closed);
  }
});

test('each action maps to its catalog permission', () => {
  assert.equal(workflow.REFERRAL_ACTION_RULES.accept.permission, 'referrals.accept');
  assert.equal(workflow.REFERRAL_ACTION_RULES.decline.permission, 'referrals.accept');
  assert.equal(workflow.REFERRAL_ACTION_RULES.complete.permission, 'referrals.complete');
  assert.equal(workflow.REFERRAL_ACTION_RULES.cancel.permission, 'referrals.update');
});

test('plans set timestamps and require reasons where needed', () => {
  const accept = workflow.planReferralTransition('requested', 'accept', '', NOW);
  assert.deepEqual(accept, { ok: true, plan: { from: 'requested', to: 'accepted', acceptedAt: NOW.toISOString(), noteLine: null } });
  const complete = workflow.planReferralTransition('accepted', 'complete', 'Seen in clinic', NOW);
  assert.equal(complete.ok && complete.plan.completedAt, NOW.toISOString());
  assert.equal(complete.ok && complete.plan.noteLine, '[2026-11-17 08:30 UTC] Complete: Seen in clinic');
  assert.equal(workflow.planReferralTransition('requested', 'decline', '  ', NOW).code, 'REASON_REQUIRED');
  assert.equal(workflow.planReferralTransition('accepted', 'cancel', undefined, NOW).code, 'REASON_REQUIRED');
  const invalid = workflow.planReferralTransition('completed', 'accept', null, NOW);
  assert.equal(invalid.code, 'INVALID_TRANSITION');
  assert.match(invalid.message, /'completed' cannot be accepted/);
});

test('notes are appended and capped at 5000 characters', () => {
  assert.equal(workflow.appendReferralNote(null, null), null);
  assert.equal(workflow.appendReferralNote('a', null), 'a');
  assert.equal(workflow.appendReferralNote('a', 'b'), 'a\nb');
  const long = workflow.appendReferralNote('x'.repeat(4999), 'tail');
  assert.equal(long.length, 5000);
  assert.ok(long.endsWith('\ntail'));
});

// ---- service -----------------------------------------------------------------------------
test('accept updates status and acceptedAt and writes one audit entry', async () => {
  reset('requested');
  const result = await service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'accept', {}, NOW);
  assert.equal(result.status, 'accepted');
  assert.equal(result.acceptedAt, NOW.toISOString());
  assert.equal(state.applied.length, 1);
  assert.equal(state.applied[0][1], 'requested', 'update is guarded by the expected current status');
  assert.equal(state.audits.length, 1);
  assert.deepEqual(
    { action: state.audits[0].action, entityType: state.audits[0].entityType, patientId: state.audits[0].patientId, old: state.audits[0].oldValues },
    { action: 'referral.accept', entityType: 'referral', patientId: PATIENT, old: { status: 'requested' } },
  );
});

test('decline records the reason in notes and the audit entry', async () => {
  reset('requested');
  const result = await service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'decline', { reason: 'Service unavailable' }, NOW);
  assert.equal(result.status, 'declined');
  assert.match(result.notes, /Decline: Service unavailable$/);
  assert.equal(state.audits[0].reason, 'Service unavailable');
});

test('invalid transitions are conflicts and write nothing', async () => {
  reset('completed');
  await assert.rejects(
    service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'accept', {}, NOW),
    (error) => error.statusCode === 409,
  );
  assert.equal(state.applied.length, 0);
  assert.equal(state.audits.length, 0);
});

test('a concurrent change is rejected instead of overwritten', async () => {
  reset('requested');
  state.applyReturnsNull = true;
  await assert.rejects(
    service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'accept', {}, NOW),
    (error) => error.statusCode === 409 && /changed by someone else/.test(error.message),
  );
  assert.equal(state.audits.length, 0);
});

test('missing reason, unknown fields, bad ids and other organizations are rejected', async () => {
  reset('requested');
  await assert.rejects(service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'cancel', {}, NOW), (e) => e.statusCode === 400);
  await assert.rejects(service.transitionReferralService(ORG, AUTH_USER, REFERRAL, 'accept', { status: 'completed' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(service.transitionReferralService(ORG, AUTH_USER, 'not-a-uuid', 'accept', {}, NOW), (e) => e.statusCode === 400);
  await assert.rejects(
    service.transitionReferralService('a1000000-0000-4000-8000-0000000000b2', AUTH_USER, REFERRAL, 'accept', {}, NOW),
    (e) => e.statusCode === 404,
  );
  assert.equal(state.applied.length, 0);
});

// ---- controller --------------------------------------------------------------------------
test('action route checks the action-specific permission', async () => {
  for (const [action, status, code, body] of [
    ['accept', 'requested', 'referrals.accept', undefined],
    ['decline', 'requested', 'referrals.accept', { reason: 'No capacity' }],
    ['complete', 'accepted', 'referrals.complete', undefined],
    ['cancel', 'accepted', 'referrals.update', { reason: 'Patient withdrew' }],
  ]) {
    reset(status);
    const response = await controller.referralActionHandler(request(body), { referralId: REFERRAL, action });
    assert.equal(response.status, 200, action);
    assert.deepEqual(state.permissions, [code], action);
  }
});

test('unknown actions are 404 and malformed JSON is 400', async () => {
  reset('requested');
  const unknown = await controller.referralActionHandler(request(undefined), { referralId: REFERRAL, action: 'approve' });
  assert.equal(unknown.status, 404);
  assert.deepEqual(state.permissions, []);
  const bad = await controller.referralActionHandler({ ...request(undefined), text: async () => '{oops' }, { referralId: REFERRAL, action: 'accept' });
  assert.equal(bad.status, 400);
});

test('PATCH cannot change status or lifecycle timestamps', async () => {
  for (const body of [{ status: 'completed' }, { acceptedAt: NOW.toISOString() }, { completedAt: NOW.toISOString() }]) {
    const response = await controller.updateReferralHandler(request(body, 'PATCH'), { referralId: REFERRAL });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match((await response.json()).error.message, /actions/);
  }
});

test('new referrals cannot be created already accepted or completed', async () => {
  for (const body of [
    { patientId: PATIENT, reason: 'x', status: 'accepted' },
    { patientId: PATIENT, reason: 'x', acceptedAt: NOW.toISOString() },
    { patientId: PATIENT, reason: 'x', completedAt: NOW.toISOString() },
  ]) {
    const response = await controller.createReferralHandler(request(body));
    assert.equal(response.status, 400, JSON.stringify(body));
  }
});
