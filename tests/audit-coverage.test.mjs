// Audit coverage tests (no database): specimen, service-request, queue and queue-entry
// writes record an audit entry with the right action, entity and patient context; and a
// source guard keeps every mutation handler in these controllers audited.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/audit-coverage.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const audits = [];
const record = (over = {}) => ({ id: 'r1', patientId: 'p1', encounterId: 'e1', status: 'requested', accessionNumber: 'TEST-ACC', labOrderId: 'l1',
  queueId: 'q1', ticketNumber: 'T-1', name: 'TEST-Queue', facilityId: 'f1', departmentId: null, active: true, ...over });

mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { recordAuditEvent: async (event) => { audits.push(event); }, writeAuditEvent: async () => {}, resolveActorStaffId: async () => 's1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async () => ({ userId: 'auth-user', organizationId: ORG }),
    requireAnyPermission: async () => ({ userId: 'auth-user', organizationId: ORG }),
  },
});
mock.module(sourceUrl('src/modules/specimens/specimen.service.ts'), {
  namedExports: {
    createSpecimenService: async () => record({ status: 'collected' }),
    getSpecimenService: async () => record({ status: 'collected' }),
    updateSpecimenService: async () => record({ status: 'received' }),
    searchSpecimensService: async () => [],
  },
});
mock.module(sourceUrl('src/modules/service-requests/service-request.service.ts'), {
  namedExports: {
    createServiceRequestService: async () => record(),
    getServiceRequestService: async () => record({ status: 'requested' }),
    updateServiceRequestService: async () => record({ status: 'active' }),
    deleteServiceRequestService: async () => record({ status: 'active' }),
    searchServiceRequestsService: async () => ({ data: [], meta: {} }),
  },
});
mock.module(sourceUrl('src/modules/queues/queue.service.ts'), {
  namedExports: {
    createQueueService: async () => record(), updateQueueService: async () => record({ active: false }),
    searchQueuesService: async () => ({ data: [], meta: {} }), getQueueService: async () => record(),
  },
});
mock.module(sourceUrl('src/modules/queue-entries/queue-entry.service.ts'), {
  namedExports: {
    createQueueEntryService: async () => record({ status: 'waiting' }), updateQueueEntryService: async () => record({ status: 'called' }),
    searchQueueEntriesService: async () => ({ data: [], meta: {} }), getQueueEntryService: async () => record(),
  },
});

mock.module(sourceUrl('src/modules/queue-entries/queue-entry.repository.ts'), {
  namedExports: { findQueueEntryScope: async () => ({ facility_id: 'f1', department_id: null }) },
});

const specimens = await import('../src/modules/specimens/specimen.controller.ts');
const serviceRequests = await import('../src/modules/service-requests/service-request.controller.ts');
const queues = await import('../src/modules/queues/queue.controller.ts');
const queueEntries = await import('../src/modules/queue-entries/queue-entry.controller.ts');
const req = (body) => ({ headers: new Headers(), url: 'http://localhost/x', nextUrl: new URL('http://localhost/x'), json: async () => body });
const last = () => audits[audits.length - 1];

test('specimen create and update are audited with patient context and old status', async () => {
  audits.length = 0;
  assert.equal((await specimens.createSpecimenHandler(req({ patientId: 'p1' }))).status, 201);
  assert.deepEqual([last().action, last().entityType, last().patientId, last().encounterId, last().organizationId], ['SPECIMEN_CREATED', 'specimens', 'p1', 'e1', ORG]);
  assert.equal((await specimens.updateSpecimenHandler(req({ status: 'received' }), 'r1')).status, 200);
  assert.deepEqual([last().action, last().oldValues, last().newValues.status, last().newValues.changedFields], ['SPECIMEN_UPDATED', { status: 'collected' }, 'received', ['status']]);
});

test('service request create, update and delete are audited', async () => {
  audits.length = 0;
  await serviceRequests.createServiceRequestHandler(req({}));
  await serviceRequests.updateServiceRequestHandler(req({ status: 'active' }), { serviceRequestId: 'r1' });
  await serviceRequests.deleteServiceRequestHandler(req(undefined), { serviceRequestId: 'r1' });
  assert.deepEqual(audits.map((a) => a.action), ['SERVICE_REQUEST_CREATED', 'SERVICE_REQUEST_UPDATED', 'SERVICE_REQUEST_DELETED']);
  assert.deepEqual(audits[1].oldValues, { status: 'requested' });
  assert.ok(audits.every((a) => a.entityType === 'service_requests' && a.patientId === 'p1'));
});

test('queue and queue entry writes are audited', async () => {
  audits.length = 0;
  await queues.createQueueHandler(req({ facilityId: 'f1', name: 'TEST-Queue' }));
  await queues.updateQueueHandler(req({ active: false }), { queueId: 'q1' });
  await queueEntries.createQueueEntryHandler(req({ patientId: 'p1' }), { queueId: 'q1' });
  await queueEntries.updateQueueEntryHandler(req({ ticketNumber: 'T-2' }), { queueEntryId: 'r1' });
  assert.deepEqual(audits.map((a) => a.action), ['QUEUE_CREATED', 'QUEUE_UPDATED', 'QUEUE_ENTRY_CREATED', 'QUEUE_ENTRY_UPDATED']);
  assert.equal(audits[2].patientId, 'p1');
});

test('every mutation handler in these controllers records an audit event', async () => {
  for (const file of [
    'src/modules/specimens/specimen.controller.ts', 'src/modules/service-requests/service-request.controller.ts',
    'src/modules/queues/queue.controller.ts', 'src/modules/queue-entries/queue-entry.controller.ts',
    'src/modules/beds/bed.controller.ts', 'src/modules/wards/ward.controller.ts', 'src/modules/rooms/room.controller.ts',
    'src/modules/locations/location.controller.ts', 'src/modules/provider-schedules/provider-schedule.controller.ts',
    'src/modules/gas-types/gas-type.controller.ts',
  ]) {
    const source = await readFile(file, 'utf8');
    const handlers = source.split(/export async function /).slice(1);
    for (const handler of handlers) {
      const name = handler.slice(0, handler.indexOf('('));
      if (!/^(create|update|delete)/.test(name)) continue;
      assert.match(handler, /recordAuditEvent\(/, `${file}: ${name} must record an audit event`);
    }
  }
});
