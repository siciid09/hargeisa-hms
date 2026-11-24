// Patient queue tests (no database): priority rules, join (ticket, duplicate guard),
// call-next (priority order + SKIP LOCKED), lifecycle actions, scope and the PATCH guard.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/queue-board.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const QUEUE = 'c1000000-0000-4000-8000-000000000001';
const ENTRY = 'c2000000-0000-4000-8000-000000000001';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T09:00:00.000Z');
const auth = { userId: 'auth-user', organizationId: ORG };

const state = { appointment: null, appointmentUpdates: [], origin: null, queueActive: true, duplicate: false, waiting: null, entry: null, raceLost: false, sql: [], audits: [], permissions: [], last: null, targets: [], staff: 's-doc', inserts: [], byId: {} };
const entryRow = (over = {}) => ({ id: ENTRY, queue_id: QUEUE, patient_id: PATIENT, appointment_id: null, encounter_id: null, ticket_number: 'U-004',
  priority: 'urgent', status: 'waiting', joined_at: '2026-11-17T08:00:00.000Z', called_at: null, service_started_at: null, completed_at: null, metadata: { history: [] }, ...over });
const client = {
  async query(text, values) {
    state.sql.push(text);
    if (/FROM hms\.appointments a/.test(text)) return { rows: state.appointment ? [state.appointment] : [] };
    if (/UPDATE hms\.appointments SET arrived_at/.test(text)) { state.appointmentUpdates.push(values); return { rows: [] }; }
    if (/SELECT queue_id, assigned_staff_id FROM hms\.queue_entries WHERE id = \$1/.test(text)) return { rows: state.origin ? [state.origin] : [] };
    if (/UPDATE hms\.queue_entries qe SET priority/.test(text)) { const row = { ...state.entry, priority: values[2], metadata: JSON.parse(values[3]) }; state.last = row; state.byId[row.id] = row; return { rows: [row] }; }
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: state.staff ? [{ id: state.staff }] : [] };
    if (/q\.service_point = \$2/.test(text)) return { rows: state.targets.filter((t) => t.service_point === values[1]) };
    if (/LEFT JOIN hms\.staff s ON s\.id = qe\.assigned_staff_id\s+WHERE qe\.id = \$1/.test(text)) return { rows: [{ ...(state.byId[values[0]] ?? state.last), patient_name: 'TEST-Patient', queue_name: 'TEST-Queue' }] };
    if (/FROM hms\.staff WHERE id = \$1/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/FROM hms.staff WHERE id = $1/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/FROM hms\.queues q/.test(text)) return { rows: values[1] === ORG ? [{ id: QUEUE, facility_id: 'f1', department_id: 'd1', name: 'TEST-Queue', active: state.queueActive }] : [] };
    if (/FROM hms\.patients WHERE id/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/pg_advisory_xact_lock/.test(text)) return { rows: [] };
    // Pay first: these test queues have no pay-first service point.
    if (/SELECT service_point FROM hms\.queues WHERE id = \$1/.test(text)) return { rows: [{ service_point: null }] };
    if (/status IN \('waiting','called','in_service'\) LIMIT 1/.test(text)) return { rows: state.duplicate ? [entryRow({ ticket_number: 'R-001' })] : [] };
    if (/count\(\*\) \+ 1 AS n/.test(text)) return { rows: [{ n: '7' }] };
    if (/INSERT INTO hms\.queue_entries/.test(text)) { const row = entryRow({ id: `c3000000-0000-4000-8000-00000000000${state.inserts.length}`, queue_id: values[0], ticket_number: values[4], priority: values[5], metadata: JSON.parse(values[7]), assigned_staff_id: values[8] }); state.inserts.push(row); state.last = row; state.byId[row.id] = row; return { rows: [row] }; }
    if (/FOR UPDATE SKIP LOCKED/.test(text)) return { rows: state.waiting ? [state.waiting] : [] };
    if (/FOR UPDATE OF qe/.test(text)) return { rows: state.entry && values[1] === ORG ? [state.entry] : [] };
    if (/UPDATE hms\.queue_entries qe SET status/.test(text)) {
      if (state.raceLost) return { rows: [] };
      const row = { ...(state.entry ?? state.waiting), status: values[2], metadata: JSON.parse(values[3]), ...(values[4] && /called_at/.test(text) ? { called_at: values[4] } : {}), ...(/assigned_staff_id = COALESCE/.test(text) ? { assigned_staff_id: values.at(-1) } : {}) };
      state.last = row; state.byId[row.id] = row; return { rows: [row] };
    }
    throw new Error(`unexpected SQL: ${text.slice(0, 80)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      if (/FROM hms\.queue_entries qe JOIN hms\.queues q/.test(text)) return { rows: [{ facility_id: 'f1', department_id: 'd1' }] };
      return client.query(text, values);
    },
    transaction: async (fn) => fn(client),
  },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, event) => { state.audits.push(event); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => 's1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code, scope) => { state.permissions.push([code, scope ?? null]); return auth; },
    requireAnyPermission: async () => auth,
  },
});

mock.module(sourceUrl('src/modules/queue-entries/queue-entry.repository.ts'), {
  namedExports: { findQueueEntryScope: async () => ({ facility_id: 'f1', department_id: 'd1' }) },
});

const workflow = await import('../src/modules/queue-entries/queue-entry.workflow.ts');
const board = await import('../src/modules/queue-entries/queue-board.ts');
const controller = await import('../src/modules/queue-entries/queue-entry.controller.ts');
const reset = () => Object.assign(state, { appointment: null, appointmentUpdates: [], origin: null, queueActive: true, duplicate: false, waiting: null, entry: null, raceLost: false, sql: [], audits: [], permissions: [], last: null, targets: [], staff: 's-doc', inserts: [], byId: {} });
const req = (body) => ({ headers: new Headers(), text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });

test('priorities: emergency, urgent, routine; legacy free text is normalised', () => {
  assert.equal(workflow.normalizeQueuePriority('STAT'), 'emergency');
  assert.equal(workflow.normalizeQueuePriority('High'), 'urgent');
  assert.equal(workflow.normalizeQueuePriority(null), 'routine');
  assert.match(workflow.QUEUE_ORDER_SQL, /WHEN 'emergency' THEN 0[\s\S]*WHEN 'urgent' THEN 1[\s\S]*ELSE 2 END, COALESCE\(\(qe\.metadata->>'callLaterAt'\)::timestamptz, qe\.joined_at\) ASC/);
  assert.equal(workflow.formatTicket('emergency', 7), 'E-007');
});

test('lifecycle: waiting -> called -> in_service -> completed, no-show and cancel from waiting/called', () => {
  assert.deepEqual(workflow.availableQueueEntryActions('waiting'), ['call', 'no_show', 'cancel']);
  assert.deepEqual(workflow.availableQueueEntryActions('called'), ['start', 'complete', 'no_show', 'cancel', 'call_later']);
  assert.deepEqual(workflow.availableQueueEntryActions('in_service'), ['complete']);
  for (const closed of ['completed', 'no_show', 'cancelled']) assert.deepEqual(workflow.availableQueueEntryActions(closed), []);
});

test('join assigns a daily ticket, starts waiting, serialises per queue and audits', async () => {
  reset();
  const entry = await board.joinQueue(auth, QUEUE, { patientId: PATIENT, priority: 'urgent' }, NOW);
  assert.deepEqual([entry.ticketNumber, entry.status, entry.priority], ['U-007', 'waiting', 'urgent']);
  assert.ok(state.sql.some((s) => /pg_advisory_xact_lock/.test(s)));
  assert.equal(state.audits[0].action, 'queue_entry.join');
});

test('join refuses duplicates, inactive queues and unknown fields', async () => {
  reset(); state.duplicate = true;
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT }, NOW), (e) => e.statusCode === 409 && /already in the queue/.test(e.message));
  reset(); state.queueActive = false;
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT }, NOW), (e) => e.statusCode === 409);
  reset();
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT, status: 'called' }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT, priority: 'vip' }, NOW), (e) => e.statusCode === 400);
  assert.equal(state.audits.length, 0);
});

test('call-next takes the top waiting entry by priority with SKIP LOCKED', async () => {
  reset(); state.waiting = entryRow();
  const called = await board.callNext(auth, QUEUE, {}, NOW);
  assert.equal(called.status, 'called');
  assert.equal(called.calledAt, NOW.toISOString());
  const pick = state.sql.find((s) => /FOR UPDATE SKIP LOCKED/.test(s));
  assert.match(pick, /status = 'waiting'/);
  assert.match(pick, /ORDER BY CASE lower/);
  assert.equal(state.audits[0].action, 'queue_entry.call');
  reset();
  await assert.rejects(board.callNext(auth, QUEUE, {}, NOW), (e) => e.statusCode === 404 && /No patients/.test(e.message));
});

test('actions enforce the lifecycle, reasons and concurrency', async () => {
  reset(); state.entry = entryRow({ status: 'completed' });
  await assert.rejects(board.actOnQueueEntry(auth, ENTRY, 'call', {}, NOW), (e) => e.statusCode === 409);
  reset(); state.entry = entryRow({ status: 'waiting' });
  await assert.rejects(board.actOnQueueEntry(auth, ENTRY, 'cancel', {}, NOW), (e) => e.statusCode === 400);
  const noShow = await board.actOnQueueEntry(auth, ENTRY, 'no_show', {}, NOW);
  assert.equal(noShow.status, 'no_show');
  assert.equal(noShow.history.at(-1).action, 'no_show');
  reset(); state.entry = entryRow({ status: 'called' }); state.raceLost = true;
  await assert.rejects(board.actOnQueueEntry(auth, ENTRY, 'start', {}, NOW), (e) => e.statusCode === 409 && /someone else/.test(e.message));
  reset();
  await assert.rejects(board.actOnQueueEntry({ ...auth, organizationId: 'a1000000-0000-4000-8000-0000000000b2' }, ENTRY, 'call', {}, NOW), (e) => e.statusCode === 404);
});

test('permissions are checked against the queue scope read from the database', async () => {
  reset(); state.waiting = entryRow();
  const response = await board.queueActionHandler(req({}), { queueId: QUEUE, action: 'call-next' });
  assert.equal(response.status, 200);
  assert.deepEqual(state.permissions, [['queue_entries.update', null], ['queue_entries.update', { facilityId: 'f1', departmentId: 'd1' }]]);
  reset();
  assert.equal((await board.queueActionHandler(req({}), { queueId: QUEUE, action: 'skip' })).status, 404);
  reset(); state.entry = entryRow({ status: 'waiting' });
  assert.equal((await board.queueEntryActionHandler(req({}), { entryId: ENTRY, action: 'call' })).status, 200);
  assert.deepEqual(state.permissions.at(-1), ['queue_entries.update', { facilityId: 'f1', departmentId: 'd1' }]);
  assert.equal((await board.queueEntryActionHandler(req({}), { entryId: ENTRY, action: 'teleport' })).status, 404);
});

test('generic PATCH cannot change queue status or timestamps', async () => {
  for (const body of [{ status: 'completed' }, { calledAt: NOW.toISOString() }, { completedAt: NOW.toISOString() }]) {
    const response = await controller.updateQueueEntryHandler(req(body), { queueEntryId: ENTRY });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
});

const PHARMACY = 'c1000000-0000-4000-8000-0000000000f1';
const LAB = 'c1000000-0000-4000-8000-0000000000f2';
const target = (id, servicePoint) => ({ id, facility_id: 'f1', department_id: null, name: `TEST-${servicePoint}`, active: true, service_point: servicePoint });

test('consult outcomes: at least one; done and refer stand alone', () => {
  assert.equal(workflow.validateConsultOutcomes([]).ok, false);
  assert.equal(workflow.validateConsultOutcomes(['done', 'pharmacy']).ok, false);
  assert.equal(workflow.validateConsultOutcomes(['refer', 'laboratory']).ok, false);
  assert.equal(workflow.validateConsultOutcomes(['teleport']).ok, false);
  assert.deepEqual(workflow.validateConsultOutcomes(['pharmacy', 'laboratory', 'pharmacy']), { ok: true, outcomes: ['pharmacy', 'laboratory'] });
  assert.equal(workflow.CONSULT_OUTCOME_RULES.admit.servicePoint, 'ward');
  assert.equal(workflow.waitMinutes('2026-11-17T08:00:00.000Z', NOW), 60);
  assert.equal(workflow.waitMinutes(null, NOW), null);
});

test('check-in can name the doctor; join stores the assigned staff', async () => {
  reset();
  const entry = await board.joinQueue(auth, QUEUE, { patientId: PATIENT, assignedStaffId: 'e1000000-0000-4000-8000-000000000001' }, NOW);
  assert.equal(entry.assignedStaffId, 'e1000000-0000-4000-8000-000000000001');
  assert.equal(entry.ticketNumber, 'R-007');
});

test('My queue: call-next only takes the doctor own or unassigned patients and assigns the caller', async () => {
  reset(); state.waiting = entryRow();
  const called = await board.callNext(auth, QUEUE, { mine: true }, NOW);
  const pick = state.sql.find((s) => /FOR UPDATE SKIP LOCKED/.test(s));
  assert.match(pick, /assigned_staff_id = \$2::uuid OR qe\.assigned_staff_id IS NULL/);
  assert.equal(called.assignedStaffId, 's-doc');
  reset(); state.staff = null; state.waiting = entryRow();
  await assert.rejects(board.callNext(auth, QUEUE, { mine: true }, NOW), (e) => e.statusCode === 409 && /not linked/.test(e.message));
  reset();
  await assert.rejects(board.callNext(auth, QUEUE, { mine: true }, NOW), (e) => e.statusCode === 404 && /waiting for you/.test(e.message));
  await assert.rejects(board.callNext(auth, QUEUE, { everyone: true }, NOW), (e) => e.statusCode === 400);
});

test('finishing a consult completes it and places the patient in each department queue', async () => {
  reset(); state.entry = entryRow({ status: 'in_service', priority: 'urgent' }); state.targets = [target(PHARMACY, 'pharmacy'), target(LAB, 'laboratory')];
  const result = await board.finishConsult(auth, ENTRY, { outcomes: ['pharmacy', 'laboratory'], note: 'TEST- review results' }, NOW);
  assert.equal(result.entry.status, 'completed');
  assert.deepEqual(result.entry.outcomes, ['pharmacy', 'laboratory']);
  assert.deepEqual(result.sentTo.map((t) => [t.outcome, t.queueId, t.ticketNumber]), [['pharmacy', PHARMACY, 'U-007'], ['laboratory', LAB, 'U-007']]);
  assert.equal(state.inserts[0].metadata.fromEntryId, ENTRY);
  assert.deepEqual(state.audits.map((a) => a.action), ['queue_entry.complete', 'queue_entry.join', 'queue_entry.join']);
});

test('finishing with done sends the patient nowhere; a missing department queue changes nothing', async () => {
  reset(); state.entry = entryRow({ status: 'called' });
  const done = await board.finishConsult(auth, ENTRY, { outcomes: ['done'] }, NOW);
  assert.equal(done.entry.status, 'completed');
  assert.deepEqual(done.sentTo, []);
  reset(); state.entry = entryRow({ status: 'in_service' });
  await assert.rejects(board.finishConsult(auth, ENTRY, { outcomes: ['radiology'] }, NOW), (e) => e.statusCode === 409 && /no active radiology queue/.test(e.message));
  assert.equal(state.audits.length, 0);
  reset(); state.entry = entryRow({ status: 'waiting' }); state.targets = [target(PHARMACY, 'pharmacy')];
  await assert.rejects(board.finishConsult(auth, ENTRY, { outcomes: ['pharmacy'] }, NOW), (e) => e.statusCode === 409);
  reset(); state.entry = entryRow({ status: 'in_service' });
  await assert.rejects(board.finishConsult(auth, ENTRY, { outcomes: ['done', 'pharmacy'] }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(board.finishConsult(auth, ENTRY, { outcomes: [] }, NOW), (e) => e.statusCode === 400);
});

test('finish is reachable through the entry action route with the queue-scoped permission', async () => {
  reset(); state.entry = entryRow({ status: 'in_service' });
  const response = await board.queueEntryActionHandler(req({ outcomes: ['done'] }), { entryId: ENTRY, action: 'finish' });
  assert.equal(response.status, 200);
  assert.deepEqual(state.permissions.at(-1), ['queue_entries.update', { facilityId: 'f1', departmentId: 'd1' }]);
});

const DOCTOR_QUEUE = QUEUE;
const LAB_ENTRY = 'c2000000-0000-4000-8000-0000000000b1';

test('a priority reason (elderly, pregnant, disabled, child, other) makes a routine patient urgent', async () => {
  reset();
  const entry = await board.joinQueue(auth, QUEUE, { patientId: PATIENT, priority: 'routine', priorityReason: 'elderly' }, NOW);
  assert.equal(entry.priority, 'urgent');
  assert.equal(entry.ticketNumber, 'U-007');
  assert.equal(entry.priorityReason, 'Elderly');
  reset();
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT, priorityReason: 'other' }, NOW), (e) => e.statusCode === 400 && /Other/.test(e.message));
  const other = await board.joinQueue(auth, QUEUE, { patientId: PATIENT, priorityReason: 'other', priorityReasonText: 'TEST- very weak' }, NOW);
  assert.equal(other.priorityReason, 'TEST- very weak');
  assert.equal(workflow.priorityWithReason('emergency', 'child'), 'emergency');
});

test('change priority needs a reason, keeps the ticket, is audited and only applies before service', async () => {
  reset(); state.entry = entryRow({ status: 'waiting', priority: 'routine', ticket_number: 'R-003' });
  const changed = await board.changePriority(auth, ENTRY, { priority: 'routine', reason: 'pregnant' }, NOW);
  assert.equal(changed.priority, 'urgent');
  assert.equal(changed.ticketNumber, 'R-003');
  assert.equal(changed.priorityReason, 'Pregnant');
  assert.equal(state.audits.at(-1).action, 'queue_entry.priority_changed');
  assert.deepEqual(state.audits.at(-1).oldValues, { priority: 'routine', priorityReason: null });
  await assert.rejects(board.changePriority(auth, ENTRY, { priority: 'urgent' }, NOW), (e) => e.statusCode === 400);
  reset(); state.entry = entryRow({ status: 'in_service' });
  await assert.rejects(board.changePriority(auth, ENTRY, { priority: 'urgent', reason: 'elderly' }, NOW), (e) => e.statusCode === 409);
});

test('"return to me" sends a lab patient back to the doctor (urgent, same doctor) when the lab clicks Done', async () => {
  reset(); state.entry = entryRow({ status: 'in_service', assigned_staff_id: 's-doc' }); state.targets = [{ id: 'c1000000-0000-4000-8000-0000000000f2', facility_id: 'f1', department_id: null, name: 'TEST-Lab', active: true, service_point: 'laboratory' }];
  const finished = await board.finishConsult(auth, ENTRY, { outcomes: ['laboratory'], returnToDoctor: true }, NOW);
  assert.equal(finished.sentTo[0].returnsToDoctor, true);
  assert.deepEqual(state.inserts[0].metadata.returnTo, { queueId: DOCTOR_QUEUE, staffId: 's-doc', fromEntryId: ENTRY });
  // The lab finishes: the patient is queued again for the doctor.
  state.entry = { ...state.inserts[0], id: LAB_ENTRY, status: 'in_service' };
  const done = await board.actOnQueueEntry(auth, LAB_ENTRY, 'complete', {}, NOW);
  assert.equal(done.status, 'completed');
  assert.equal(done.returned.returned, true);
  const back = state.inserts.at(-1);
  assert.deepEqual([back.queue_id, back.priority, back.assigned_staff_id, back.metadata.priorityReason], [DOCTOR_QUEUE, 'urgent', 's-doc', 'Returning with results']);
});

test('without "return to me" the lab Done ends the visit; "Send back to doctor" returns it by hand', async () => {
  reset(); state.entry = entryRow({ id: LAB_ENTRY, status: 'in_service', metadata: { history: [], fromEntryId: ENTRY } });
  const done = await board.actOnQueueEntry(auth, LAB_ENTRY, 'complete', {}, NOW);
  assert.equal(done.returned, null);
  assert.equal(state.inserts.length, 0);
  reset(); state.entry = entryRow({ id: LAB_ENTRY, status: 'called', metadata: { history: [], fromEntryId: ENTRY } }); state.origin = { queue_id: DOCTOR_QUEUE, assigned_staff_id: 's-doc' };
  const sent = await board.sendBackToDoctor(auth, LAB_ENTRY, {}, NOW);
  assert.equal(sent.returned.returned, true);
  assert.equal(state.inserts.at(-1).assigned_staff_id, 's-doc');
  reset(); state.entry = entryRow({ id: LAB_ENTRY, status: 'called', metadata: { history: [] } });
  await assert.rejects(board.sendBackToDoctor(auth, LAB_ENTRY, {}, NOW), (e) => e.statusCode === 409 && /not sent from a consultation/.test(e.message));
});

test('checking in from today\'s appointment uses its doctor and records arrival without changing its status', async () => {
  const APPT = 'a2000000-0000-4000-8000-000000000001';
  reset(); state.appointment = { patient_id: PATIENT, facility_id: 'f1', provider_staff_id: 'e1000000-0000-4000-8000-000000000009', status: 'booked' };
  const entry = await board.joinQueue(auth, QUEUE, { patientId: PATIENT, appointmentId: APPT }, NOW);
  assert.equal(entry.assignedStaffId, 'e1000000-0000-4000-8000-000000000009');
  assert.deepEqual(state.appointmentUpdates[0], [APPT, NOW.toISOString()]);
  assert.ok(!state.sql.some((sql) => /UPDATE hms\.appointments SET status/.test(sql)));
  reset(); state.appointment = { patient_id: 'd0000000-0000-4000-8000-000000000099', facility_id: 'f1', provider_staff_id: null, status: 'booked' };
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT, appointmentId: APPT }, NOW), (e) => e.statusCode === 400 && /another patient/.test(e.message));
  reset(); state.appointment = { patient_id: PATIENT, facility_id: 'f1', provider_staff_id: null, status: 'cancelled' };
  await assert.rejects(board.joinQueue(auth, QUEUE, { patientId: PATIENT, appointmentId: APPT }, NOW), (e) => e.statusCode === 409);
  assert.equal(state.appointmentUpdates.length, 0);
});

test('My Queue: each role sees only the queues it works; admin sees all; untyped queues only for reception', () => {
  const qs = [{ id: 'opd', servicePoint: 'opd' }, { id: 'lab', servicePoint: 'laboratory' }, { id: 'ph', servicePoint: 'pharmacy' }, { id: 'er', servicePoint: 'emergency' }, { id: 'ward', servicePoint: 'ward' }, { id: 'x', servicePoint: null }];
  const ids = (role) => workflow.queuesForRole(role, qs).map((q) => q.id);
  assert.deepEqual(ids('doctor'), ['opd', 'er']);
  assert.deepEqual(ids('nurse'), ['opd', 'er', 'ward']);
  assert.deepEqual(ids('laboratory-technician'), ['lab']);
  assert.deepEqual(ids('pharmacist'), ['ph']);
  assert.deepEqual(ids('receptionist'), ['opd', 'er', 'x']);
  assert.deepEqual(ids('admin'), ['opd', 'lab', 'ph', 'er', 'ward', 'x']);
  assert.deepEqual(ids('billing-officer'), []);
});
