// Incident reporting tests (no database): lifecycle, two-person sign-off, numbering,
// reporter-only visibility, action permission scoping and audit.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/incidents.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const FACILITY = 'f1000000-0000-4000-8000-000000000001';
const DEPT = 'e1000000-0000-4000-8000-000000000001';
const INC = 'c3000000-0000-4000-8000-000000000001';
const APP_USER = 'b1000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T10:00:00.000Z');
const auth = { userId: 'auth-me', organizationId: ORG };

const state = { row: null, raceLost: false, audits: [], sql: [], granted: new Set(), checks: [] };
const incidentRow = (over = {}) => ({ id: INC, facility_id: FACILITY, patient_id: null, encounter_id: null, department_id: DEPT, incident_number: 'INC-2026-00003',
  incident_type: 'fall', severity: 'moderate', description: 'TEST- patient slipped', occurred_at: null, reported_at: NOW.toISOString(), reported_by_user_id: APP_USER,
  assigned_to_user_id: null, status: 'reported', investigation_summary: null, corrective_action: null, closed_at: null, metadata: { reviews: {}, history: [] }, ...over });
const client = {
  async query(text, values) {
    state.sql.push(text);
    if (/FROM hms\.facilities WHERE id/.test(text)) return { rowCount: values[1] === ORG ? 1 : 0, rows: [{}] };
    if (/FROM hms\.departments WHERE id/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/FROM hms\.app_users u/.test(text)) return { rows: [{ id: APP_USER, name: 'TEST Me' }] };
    if (/pg_advisory_xact_lock/.test(text)) return { rows: [] };
    if (/MAX\(substring\(i\.incident_number[\s\S]*\+ 1 AS n[\s\S]*f\.organization_id = \$1/.test(text)) { state.numberArgs = values; return { rows: [{ n: '3' }] }; }
    if (/INSERT INTO hms\.incidents/.test(text)) return { rows: [incidentRow({ incident_number: values[4], incident_type: values[5], severity: values[6], metadata: JSON.parse(values[11]) })] };
    if (/FOR UPDATE OF i/.test(text)) return { rows: state.row && values[1] === ORG ? [state.row] : [] };
    if (/UPDATE hms\.incidents i SET/.test(text)) {
      if (state.raceLost) return { rows: [] };
      state.row = { ...state.row, status: values[2], assigned_to_user_id: values[3], investigation_summary: values[4] ?? state.row.investigation_summary,
        corrective_action: values[5] ?? state.row.corrective_action, closed_at: values[2] === 'closed' ? values[6] : state.row.closed_at, metadata: JSON.parse(values[7]) };
      return { rows: [state.row] };
    }
    if (/SELECT i\.facility_id, i\.department_id/.test(text)) return { rows: [{ facility_id: FACILITY, department_id: DEPT }] };
    if (/WHERE i\.id = \$1 AND f\.organization_id = \$2$/m.test(text) || /COUNT\(\*\) OVER\(\)/.test(text) || /WHERE i\.id = \$1 AND f\.organization_id = \$2/.test(text)) return { rows: state.row ? [state.row] : [] };
    throw new Error(`unexpected SQL: ${text.slice(0, 90)}`);
  },
};
const { ForbiddenError } = await import('../src/lib/errors.ts');
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => 's1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code) => { if (!state.granted.has(code)) throw new ForbiddenError(`Forbidden ${code}`); return auth; },
    checkPermission: async (_req, code, options) => { state.checks.push([code, options ?? null]); return { allowed: state.granted.has(code) }; },
    requireAnyPermission: async () => auth,
  },
});

const wf = await import('../src/modules/incidents/incident.workflow.ts');
const incidents = await import('../src/modules/incidents/incidents.ts');
const reset = (status = 'reported', over = {}) => Object.assign(state, { row: incidentRow({ status, ...over }), raceLost: false, audits: [], sql: [], checks: [] });
const req = (body) => ({ headers: new Headers(), nextUrl: new URL('http://localhost/api/v1/incidents'), text: async () => (body === undefined ? '' : JSON.stringify(body)) });
const st = (status, reviews = {}) => ({ status, investigationSummary: null, correctiveAction: null, reviews });

test('severities and lifecycle match the owner decision', () => {
  assert.deepEqual(wf.INCIDENT_SEVERITIES, ['near_miss', 'minor', 'moderate', 'major', 'critical']);
  assert.deepEqual(wf.availableIncidentActions(st('reported')), ['assign']);
  assert.deepEqual(wf.availableIncidentActions(st('under_review')), ['assign', 'resolve']);
  assert.deepEqual(wf.availableIncidentActions(st('resolved')), ['department_review', 'quality_review', 'return']);
  assert.deepEqual(wf.availableIncidentActions(st('resolved', { department: { byAuthUserId: 'a', at: '' }, quality: { byAuthUserId: 'b', at: '' } })), ['return', 'close']);
  assert.deepEqual(wf.availableIncidentActions(st('closed')), []);
  assert.equal(wf.formatIncidentNumber(2026, 42), 'INC-2026-00042');
});

test('closing needs both sign-offs from two different people', () => {
  const dept = wf.planIncidentAction(st('resolved'), 'department_review', { notes: 'ok' }, 'head', NOW);
  assert.equal(dept.ok, true);
  assert.equal(wf.planIncidentAction(st('resolved', dept.reviews), 'quality_review', {}, 'head', NOW).code, 'SAME_REVIEWER');
  assert.equal(wf.planIncidentAction(st('resolved', dept.reviews), 'close', {}, 'x', NOW).code, 'REVIEWS_MISSING');
  const quality = wf.planIncidentAction(st('resolved', dept.reviews), 'quality_review', {}, 'qo', NOW);
  assert.equal(wf.planIncidentAction(st('resolved', quality.reviews), 'close', {}, 'x', NOW).ok, true);
});

test('findings need summary and corrective action; returning clears sign-offs and needs a reason', () => {
  assert.equal(wf.planIncidentAction(st('under_review'), 'resolve', { investigationSummary: 'x' }, 'u', NOW).code, 'VALIDATION');
  assert.equal(wf.planIncidentAction(st('resolved', { department: { byAuthUserId: 'h', at: '' } }), 'return', {}, 'h', NOW).code, 'VALIDATION');
  const back = wf.planIncidentAction(st('resolved', { department: { byAuthUserId: 'h', at: '' } }), 'return', { reason: 'more detail' }, 'h', NOW);
  assert.deepEqual([back.to, back.reviews], ['under_review', {}]);
});

// Browser walkthrough 2026-11-18: numbering per facility gave two incidents INC-2026-00001 in
// one hospital (two facilities share one incident list).
test('report numbers the incident per organization under a lock and audits it', async () => {
  reset();
  const incident = await incidents.reportIncident(auth, { facilityId: FACILITY, departmentId: DEPT, incidentType: 'fall', severity: 'major', description: 'TEST- patient slipped in corridor' }, NOW);
  assert.deepEqual([incident.incidentNumber, incident.status, incident.severity, incident.isMine], ['INC-2026-00003', 'reported', 'major', true]);
  assert.ok(state.sql.some((s) => /pg_advisory_xact_lock/.test(s)));
  assert.equal(state.numberArgs[0], auth.organizationId, 'numbered across the whole organization');
  assert.equal(state.audits[0].action, 'incident.report');
});

test('report validation: severity, type, short description, future time, other organization', async () => {
  reset();
  const base = { facilityId: FACILITY, incidentType: 'fall', severity: 'minor', description: 'TEST- long enough text' };
  for (const bad of [{ ...base, severity: 'catastrophic' }, { ...base, incidentType: 'gossip' }, { ...base, description: 'short' }, { ...base, status: 'closed' },
    { ...base, occurredAt: '2030-01-01T00:00:00.000Z' }]) {
    await assert.rejects(incidents.reportIncident(auth, bad, NOW), (e) => e.statusCode === 400, JSON.stringify(bad));
  }
  await assert.rejects(incidents.reportIncident({ ...auth, organizationId: 'a1000000-0000-4000-8000-0000000000b2' }, base, NOW), (e) => e.statusCode === 404);
});

test('without incidents.read a reporter only sees their own reports', () => {
  const own = incidents.buildIncidentWhere(ORG, { page: 1, limit: 20 }, APP_USER, true);
  assert.equal(own.where, 'f.organization_id = $1 AND i.reported_by_user_id = $2');
  assert.deepEqual(own.values, [ORG, APP_USER]);
  assert.match(incidents.buildIncidentWhere(ORG, { page: 1, limit: 20 }, null, true).where, /AND false$/);
  assert.equal(incidents.buildIncidentWhere(ORG, { page: 1, limit: 20 }, APP_USER, false).where, 'f.organization_id = $1');
  assert.match(incidents.buildIncidentWhere(ORG, { awaiting: 'quality_review', page: 1, limit: 20 }, APP_USER, false).where, /NOT \(i\.metadata->'reviews' \? 'quality'\)/);
});

test('full lifecycle through the service with audit at every step', async () => {
  reset('reported');
  await incidents.actOnIncident(auth, INC, 'assign', {}, NOW);
  assert.equal(state.row.assigned_to_user_id, APP_USER, 'assign defaults to self');
  await incidents.actOnIncident(auth, INC, 'resolve', { investigationSummary: 'TEST- wet floor', correctiveAction: 'TEST- signage' }, NOW);
  await incidents.actOnIncident(auth, INC, 'department_review', { notes: 'TEST- agreed' }, NOW);
  await assert.rejects(incidents.actOnIncident(auth, INC, 'quality_review', {}, NOW), (e) => e.statusCode === 409 && /two different people/.test(e.message));
  await assert.rejects(incidents.actOnIncident(auth, INC, 'close', {}, NOW), (e) => e.statusCode === 400);
  await incidents.actOnIncident({ ...auth, userId: 'auth-quality' }, INC, 'quality_review', {}, NOW);
  const closed = await incidents.actOnIncident(auth, INC, 'close', {}, NOW);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.reviews.department.byName, 'TEST Me');
  assert.deepEqual(state.audits.map((a) => a.action), ['incident.assign', 'incident.resolve', 'incident.department_review', 'incident.quality_review', 'incident.close']);
  await assert.rejects(incidents.actOnIncident(auth, INC, 'assign', {}, NOW), (e) => e.statusCode === 409);
});

test('concurrent change is refused', async () => {
  reset('reported'); state.raceLost = true;
  await assert.rejects(incidents.actOnIncident(auth, INC, 'assign', {}, NOW), (e) => e.statusCode === 409 && /someone else/.test(e.message));
  assert.equal(state.audits.length, 0);
});

test('action permissions are checked against the incident facility and department', async () => {
  reset('resolved');
  state.granted = new Set(['incidents.read', 'incidents.quality_review']);
  assert.equal((await incidents.incidentActionHandler(req({}), { incidentId: INC, action: 'department_review' })).status, 403);
  assert.deepEqual(state.checks[0], ['incidents.department_review', { facilityId: FACILITY, departmentId: DEPT }]);
  reset('resolved');
  assert.equal((await incidents.incidentActionHandler(req({ reason: 'TEST- more' }), { incidentId: INC, action: 'return' })).status, 200, 'either reviewer may return');
  assert.equal((await incidents.incidentActionHandler(req({}), { incidentId: INC, action: 'delete' })).status, 404);
  state.granted = new Set(['incidents.create']);
  assert.equal((await incidents.incidentActionHandler(req({}), { incidentId: INC, action: 'assign' })).status, 403, 'reporters cannot act on incidents');
});
