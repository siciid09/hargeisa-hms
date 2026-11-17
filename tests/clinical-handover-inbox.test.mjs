// Clinical handover inbox tests (no database): server-side identity for to_me/from_me,
// tenant scoping, filters, permission, and that create/update can't set acknowledgement.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/clinical-handover-inbox.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const ME = 'b0000000-0000-4000-8000-0000000000f1';
const OTHER = 'b0000000-0000-4000-8000-0000000000f2';
const state = { staffId: ME, calls: [], permissions: [], serviceCalls: [] };

mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      state.calls.push({ text, values });
      return { rows: [{
        id: 'h1', patient_id: 'p1', encounter_id: null, admission_id: null, department_id: null, from_staff_id: OTHER, to_staff_id: ME,
        handover_type: 'shift', handed_over_at: new Date('2026-11-17T06:00:00Z'), situation: 'TEST-', background: null, assessment: null,
        recommendation: null, pending_items: null, acknowledged_at: null, patient_mrn: 'MRN-1', patient_name: 'TEST-E2E Patient',
        from_staff_name: 'A', to_staff_name: 'B', department_name: null, total_count: '1',
      }] };
    },
    transaction: async (fn) => fn({}),
  },
});
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { resolveActorStaffId: async () => state.staffId, recordAuditEvent: async () => {}, writeAuditEvent: async () => {} },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code) => { state.permissions.push(code); return { userId: 'auth-user', organizationId: ORG }; },
    requireAnyPermission: async () => ({ userId: 'auth-user', organizationId: ORG }),
  },
});
mock.module(sourceUrl('src/modules/clinical-handovers/clinical-handover.service.ts'), {
  namedExports: {
    createClinicalHandoverService: async (org, body) => { state.serviceCalls.push(['create', body]); return { id: 'h2', patientId: 'p1', encounterId: null, handoverType: body.handoverType }; },
    updateClinicalHandoverService: async (org, id, body) => { state.serviceCalls.push(['update', body]); return { id, patientId: 'p1', encounterId: null, handoverType: 'shift' }; },
    getClinicalHandoverService: async () => ({ id: 'h1', patientId: 'p1', encounterId: null, handoverType: 'shift', toStaffId: ME, acknowledgedAt: '2026-11-17T07:00:00Z' }),
    searchClinicalHandoversService: async () => ({ data: [], meta: {} }),
    deleteClinicalHandoverService: async () => {},
  },
});

const inbox = await import('../src/modules/clinical-handovers/clinical-handover-inbox.ts');
const controller = await import('../src/modules/clinical-handovers/clinical-handover.controller.ts');
const request = (body) => ({ headers: new Headers(), nextUrl: new URL('http://localhost/api/v1/clinical-handovers'), json: async () => body });

test('to_me / from_me use the caller staff id resolved on the server', () => {
  const toMe = inbox.buildHandoverInboxWhere(ORG, ME, { box: 'to_me', page: 1, limit: 20 });
  assert.equal(toMe.where, 'p.organization_id = $1 AND ch.to_staff_id = $2');
  assert.deepEqual(toMe.values, [ORG, ME]);
  const fromMe = inbox.buildHandoverInboxWhere(ORG, ME, { box: 'from_me', pending: 'true', page: 1, limit: 20 });
  assert.match(fromMe.where, /ch\.from_staff_id = \$2 AND ch\.acknowledged_at IS NULL/);
});

test('unacknowledged and all boxes stay organization-scoped and need no staff link', () => {
  assert.equal(inbox.buildHandoverInboxWhere(ORG, null, { box: 'unacknowledged', page: 1, limit: 20 }).where, 'p.organization_id = $1 AND ch.acknowledged_at IS NULL');
  assert.equal(inbox.buildHandoverInboxWhere(ORG, null, { box: 'all', page: 1, limit: 20 }).where, 'p.organization_id = $1');
});

test('personal boxes refuse accounts without a staff link', () => {
  assert.throws(() => inbox.buildHandoverInboxWhere(ORG, null, { box: 'to_me', page: 1, limit: 20 }), (error) => error.statusCode === 403);
});

test('there is no staff-id parameter a client could spoof', async () => {
  await assert.rejects(inbox.listHandoverInbox(ORG, 'auth-user', { box: 'to_me', toStaffId: OTHER }), (error) => error.statusCode === 400);
});

test('list marks handovers addressed to the caller and requires clinical_handovers.read', async () => {
  state.permissions = []; state.calls = []; state.staffId = ME;
  const response = await inbox.handoverInboxHandler({ nextUrl: new URL('http://localhost/api/v1/clinical-handovers/inbox?box=to_me&pending=true&q=TEST-') });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(state.permissions, ['clinical_handovers.read']);
  assert.equal(body.data[0].isForMe, true);
  assert.equal(body.data[0].isFromMe, false);
  assert.equal(body.meta.staffLinked, true);
  assert.deepEqual(state.calls[0].values.slice(0, 3), [ORG, ME, '%TEST-%']);
});

test('create cannot set acknowledgement', async () => {
  state.serviceCalls = [];
  const response = await controller.createClinicalHandoverHandler(request({ patientId: 'p1', toStaffId: OTHER, handoverType: 'shift', acknowledgedAt: '2026-11-17T07:00:00Z' }));
  assert.equal(response.status, 400);
  assert.equal(state.serviceCalls.length, 0);
});

test('update cannot set or clear acknowledgement, nor reassign an acknowledged handover', async () => {
  state.serviceCalls = [];
  for (const body of [{ acknowledgedAt: null }, { acknowledgedAt: '2026-11-17T08:00:00Z' }, { toStaffId: OTHER }]) {
    const response = await controller.updateClinicalHandoverHandler(request(body), 'h1');
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  const ok = await controller.updateClinicalHandoverHandler(request({ pendingItems: 'TEST- follow up' }), 'h1');
  assert.equal(ok.status, 200);
  assert.equal(state.serviceCalls.length, 1);
});
