import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const routeQueueId = '10000000-0000-4000-8000-000000000001';
const mismatchedQueueId = '20000000-0000-4000-8000-000000000002';
const organizationId = '30000000-0000-4000-8000-000000000003';

let denied = false;
let permissionChecks = [];
let serviceCalls = [];

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (...args) => {
      permissionChecks.push(args);
      if (denied) {
        const error = new Error('Permission denied.');
        error.name = 'ForbiddenError';
        error.statusCode = 403;
        throw error;
      }
      return { organizationId };
    },
  },
});

mock.module(sourceUrl('src/modules/queue-entries/queue-entry.service.ts'), {
  namedExports: {
    createQueueEntryService: async (...args) => {
      serviceCalls.push({ name: 'create', args });
      return { id: 'synthetic-entry' };
    },
    searchQueueEntriesService: async (...args) => {
      serviceCalls.push({ name: 'search', args });
      return { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } };
    },
  },
});

mock.module(sourceUrl('src/lib/response.ts'), {
  namedExports: {
    successResponse: (data, status = 200, meta) => new Response(JSON.stringify({ success: true, data, meta }), { status }),
    errorResponse: (error) => new Response(JSON.stringify({
      success: false,
      error: { code: error.name, message: error.message },
    }), { status: error.statusCode ?? 500 }),
  },
});

const { createQueueEntryHandler, searchQueueEntriesHandler } = await import(
  '../src/modules/queue-entries/queue-entry.controller.ts'
);

function reset({ deny = false } = {}) {
  denied = deny;
  permissionChecks = [];
  serviceCalls = [];
}

function makePostRequest(body) {
  return new Request('http://127.0.0.1/api/v1/queues/queue/entries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST mismatched queue ID is a 400 validation response after permission is checked', async () => {
  reset();
  const response = await createQueueEntryHandler(makePostRequest({
    queueId: mismatchedQueueId,
    facilityId: '40000000-0000-4000-8000-000000000004',
    departmentId: '50000000-0000-4000-8000-000000000005',
  }), { queueId: routeQueueId });
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.error.code, 'ValidationError');
  assert.equal(payload.error.message, 'Queue ID in the request body does not match the route queue ID.');
  assert.equal(permissionChecks.length, 1);
  assert.equal(permissionChecks[0][1], 'queue_entries.create');
  assert.deepEqual(serviceCalls, []);
});

test('GET mismatched queue ID is a 400 validation response after permission is checked', async () => {
  reset();
  const response = await searchQueueEntriesHandler({
    nextUrl: new URL(`http://127.0.0.1/api/v1/queues/${routeQueueId}/entries?queueId=${mismatchedQueueId}`),
  }, { queueId: routeQueueId });
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.error.code, 'ValidationError');
  assert.equal(payload.error.message, 'Queue ID in the query does not match the route queue ID.');
  assert.equal(permissionChecks.length, 1);
  assert.equal(permissionChecks[0][1], 'queue_entries.read');
  assert.deepEqual(serviceCalls, []);
});

test('POST mismatch remains forbidden when the caller lacks permission', async () => {
  reset({ deny: true });
  const response = await createQueueEntryHandler(makePostRequest({ queueId: mismatchedQueueId }), {
    queueId: routeQueueId,
  });
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error.code, 'ForbiddenError');
  assert.equal(permissionChecks.length, 1);
  assert.equal(permissionChecks[0][1], 'queue_entries.create');
  assert.deepEqual(serviceCalls, []);
});
