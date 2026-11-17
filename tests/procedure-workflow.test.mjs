// Procedure lifecycle tests (no database): workflow rules, queue filter SQL, the transition
// with a fake transaction client, action permission mapping, and the PATCH status guard.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/procedure-workflow.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const AUTH_USER = 'b0000000-0000-4000-8000-000000000001';
const STAFF = 'b0000000-0000-4000-8000-0000000000f1';
const PROC = 'c0000000-0000-4000-8000-000000000001';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T10:00:00.000Z');

const state = { row: null, raceLost: false, audits: [], updates: [], permissions: [] };
const baseRow = (status) => ({
  id: PROC, patient_id: PATIENT, encounter_id: null, service_request_id: null, code_system: null, code: 'TEST-1', name: 'TEST-Suture',
  status, performed_start: status === 'scheduled' ? '2026-11-18T08:00:00.000Z' : null, performed_end: null, performer_staff_id: null,
  location_id: null, reason: null, outcome: null, complications: null, note: null, metadata: {},
});
const fakeClient = {
  async query(text, values) {
    if (/FOR UPDATE OF pr/.test(text)) return { rows: state.row && values[0] === PROC && values[1] === ORG ? [{ ...state.row }] : [] };
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: [{ id: STAFF }] };
    if (/UPDATE hms\.procedures pr/.test(text)) {
      state.updates.push(values);
      if (state.raceLost || state.row.status !== values[1]) return { rows: [] };
      const [, , status, setStart, now, setEnd, performer, outcome, complications, note] = values;
      state.row = {
        ...state.row, status,
        performed_start: setStart ? now : state.row.performed_start,
        performed_end: setEnd ? now : state.row.performed_end,
        performer_staff_id: state.row.performer_staff_id ?? performer,
        outcome: outcome ?? state.row.outcome, complications: complications ?? state.row.complications, note,
      };
      return { rows: [{ ...state.row }] };
    }
    throw new Error(`Unexpected query: ${text.slice(0, 80)}`);
  },
};
const queries = [];
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => { queries.push({ text, values }); return { rows: [] }; },
    transaction: async (fn) => fn(fakeClient),
  },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: {
    writeAuditEvent: async (_client, event) => { state.audits.push(event); },
    recordAuditEvent: async () => {}, resolveActorStaffId: async () => STAFF,
  },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code) => { state.permissions.push(code); return { userId: AUTH_USER, organizationId: ORG }; },
    requireAnyPermission: async () => ({ userId: AUTH_USER, organizationId: ORG }),
  },
});

const workflow = await import('../src/modules/procedures/procedure.workflow.ts');
const queue = await import('../src/modules/procedures/procedure-queue.ts');
const validation = await import('../src/modules/procedures/procedure.validation.ts');

const reset = (status) => { state.row = baseRow(status); state.raceLost = false; state.audits = []; state.updates = []; state.permissions = []; };
const request = (body) => ({ headers: new Headers(), nextUrl: new URL('http://localhost/api/v1/procedures'), text: async () => (body === undefined ? '' : body) });

// ---- rules -------------------------------------------------------------------------------
test('available actions follow scheduled -> in_progress -> completed', () => {
  assert.deepEqual(workflow.availableProcedureActions('scheduled'), ['start', 'complete', 'cancel']);
  assert.deepEqual(workflow.availableProcedureActions('in_progress'), ['complete', 'cancel']);
  assert.deepEqual(workflow.availableProcedureActions('completed'), ['mark_error']);
  for (const closed of ['cancelled', 'entered_in_error', 'other']) assert.deepEqual(workflow.availableProcedureActions(closed), []);
});

test('start replaces a planned time; complete only fills missing times', () => {
  const start = workflow.planProcedureTransition({ status: 'scheduled', performedStart: '2026-11-18T08:00:00Z', performedEnd: null }, 'start', {}, NOW);
  assert.equal(start.ok && start.plan.setPerformedStart, true);
  const done = workflow.planProcedureTransition({ status: 'in_progress', performedStart: '2026-11-17T09:00:00Z', performedEnd: null }, 'complete', { outcome: ' healed ' }, NOW);
  assert.equal(done.ok && done.plan.setPerformedStart, false);
  assert.equal(done.ok && done.plan.setPerformedEnd, true);
  assert.equal(done.ok && done.plan.outcome, 'healed');
});

test('cancel and mark_error require a reason; invalid moves are rejected', () => {
  assert.equal(workflow.planProcedureTransition({ status: 'scheduled', performedStart: null, performedEnd: null }, 'cancel', {}, NOW).code, 'REASON_REQUIRED');
  assert.equal(workflow.planProcedureTransition({ status: 'completed', performedStart: null, performedEnd: null }, 'mark_error', { reason: ' ' }, NOW).code, 'REASON_REQUIRED');
  assert.equal(workflow.planProcedureTransition({ status: 'completed', performedStart: null, performedEnd: null }, 'start', {}, NOW).code, 'INVALID_TRANSITION');
  assert.equal(workflow.PROCEDURE_ACTION_RULES.mark_error.permission, 'procedures.delete');
  assert.equal(workflow.PROCEDURE_ACTION_RULES.start.permission, 'procedures.update');
});

test('new procedures may only start scheduled, in progress or completed', () => {
  const ok = validation.createProcedureSchema.safeParse({ patientId: PATIENT, name: 'TEST-x', status: 'scheduled' });
  assert.equal(ok.success, true);
  assert.equal(validation.createProcedureSchema.safeParse({ patientId: PATIENT, name: 'TEST-x' }).data?.status, 'completed');
  for (const status of ['cancelled', 'entered_in_error', 'done']) {
    assert.equal(validation.createProcedureSchema.safeParse({ patientId: PATIENT, name: 'TEST-x', status }).success, false, status);
  }
});

// ---- queue -------------------------------------------------------------------------------
test('queue filters are organization-scoped and parameterised', () => {
  const { where, values } = queue.buildProcedureQueueWhere(ORG, {
    status: 'open', from: '2026-11-01T00:00:00Z', performerStaffId: STAFF, q: "x'; drop", page: 1, limit: 20,
  });
  assert.ok(where.startsWith('p.organization_id = $1'));
  assert.match(where, /pr\.status = ANY\(\$2::text\[\]\)/);
  assert.match(where, /pr\.performed_start >= \$3::timestamptz/);
  assert.match(where, /pr\.performer_staff_id = \$4/);
  assert.doesNotMatch(where, /drop/);
  assert.deepEqual(values, [ORG, ['scheduled', 'in_progress'], '2026-11-01T00:00:00Z', STAFF, "%x'; drop%"]);
});

test('queue rejects bad filters and reversed date ranges', async () => {
  for (const filters of [{ status: 'done' }, { from: 'yesterday' }, { limit: '1000' }, { organizationId: ORG },
    { from: '2026-11-10T00:00:00Z', to: '2026-11-01T00:00:00Z' }]) {
    await assert.rejects(queue.listProcedureQueue(ORG, filters), (error) => error.statusCode === 400, JSON.stringify(filters));
  }
});

// ---- transitions -------------------------------------------------------------------------
test('start sets actual start time, performer, and audits', async () => {
  reset('scheduled');
  const result = await queue.transitionProcedure(ORG, AUTH_USER, PROC, 'start', {}, NOW);
  assert.equal(result.status, 'in_progress');
  assert.equal(result.performedStart, NOW.toISOString());
  assert.equal(result.performerStaffId, STAFF);
  assert.equal(state.updates[0][1], 'scheduled', 'update guarded by expected status');
  assert.deepEqual([state.audits.length, state.audits[0].action, state.audits[0].oldValues], [1, 'procedure.start', { status: 'scheduled' }]);
});

test('complete records outcome and end time; mark_error keeps the record with a note', async () => {
  reset('in_progress');
  const done = await queue.transitionProcedure(ORG, AUTH_USER, PROC, 'complete', { outcome: 'TEST- ok', complications: 'none' }, NOW);
  assert.deepEqual([done.status, done.performedEnd, done.outcome, done.complications], ['completed', NOW.toISOString(), 'TEST- ok', 'none']);
  const wrong = await queue.transitionProcedure(ORG, AUTH_USER, PROC, 'mark_error', { reason: 'TEST- wrong patient' }, NOW);
  assert.equal(wrong.status, 'entered_in_error');
  assert.match(wrong.note, /Mark entered in error: TEST- wrong patient$/);
  assert.equal(state.audits[1].reason, 'TEST- wrong patient');
});

test('conflicts, races, unknown fields and other organizations write nothing', async () => {
  reset('cancelled');
  await assert.rejects(queue.transitionProcedure(ORG, AUTH_USER, PROC, 'start', {}, NOW), (e) => e.statusCode === 409);
  reset('scheduled');
  state.raceLost = true;
  await assert.rejects(queue.transitionProcedure(ORG, AUTH_USER, PROC, 'start', {}, NOW), (e) => e.statusCode === 409 && /someone else/.test(e.message));
  reset('scheduled');
  await assert.rejects(queue.transitionProcedure(ORG, AUTH_USER, PROC, 'start', { status: 'completed' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(queue.transitionProcedure(ORG, AUTH_USER, 'nope', 'start', {}, NOW), (e) => e.statusCode === 400);
  await assert.rejects(queue.transitionProcedure('a1000000-0000-4000-8000-0000000000b2', AUTH_USER, PROC, 'start', {}, NOW), (e) => e.statusCode === 404);
  assert.equal(state.audits.length, 0);
});

// ---- handlers ----------------------------------------------------------------------------
test('action route permissions: update for lifecycle, delete for mark_error; unknown -> 404; bad JSON -> 400', async () => {
  for (const [action, status, code, body] of [
    ['start', 'scheduled', 'procedures.update', undefined],
    ['cancel', 'scheduled', 'procedures.update', '{"reason":"TEST-"}'],
    ['mark_error', 'completed', 'procedures.delete', '{"reason":"TEST-"}'],
  ]) {
    reset(status);
    const response = await queue.procedureActionHandler(request(body), { procedureId: PROC, action });
    assert.equal(response.status, 200, action);
    assert.deepEqual(state.permissions, [code], action);
  }
  reset('scheduled');
  assert.equal((await queue.procedureActionHandler(request(undefined), { procedureId: PROC, action: 'delete' })).status, 404);
  assert.deepEqual(state.permissions, []);
  assert.equal((await queue.procedureActionHandler(request('{bad'), { procedureId: PROC, action: 'start' })).status, 400);
});

test('list route requires procedures.read', async () => {
  state.permissions = [];
  const response = await queue.procedureQueueHandler({ nextUrl: new URL('http://localhost/api/v1/procedures?status=open') });
  assert.equal(response.status, 200);
  assert.deepEqual(state.permissions, ['procedures.read']);
});
