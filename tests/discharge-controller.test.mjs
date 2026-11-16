import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationA = 'd1000000-0000-4000-8000-000000000001';
const organizationB = 'd1000000-0000-4000-8000-000000000002';
const authUserA = 'd2000000-0000-4000-8000-000000000001';
const authUserB = 'd2000000-0000-4000-8000-000000000002';
const admissionId = 'd3000000-0000-4000-8000-000000000001';
const dischargeId = 'd4000000-0000-4000-8000-000000000001';

let granted = false;
let permissionCalls = [];
let serviceCalls = [];

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

const { ForbiddenError } = await import('../src/lib/errors.ts');

mock.module(sourceUrl('src/lib/response.ts'), {
  namedExports: {
    successResponse: (data, status = 200) => new Response(JSON.stringify({ success: true, data }), { status }),
    errorResponse: (error) => new Response(JSON.stringify({
      success: false,
      error: { code: error.name, message: error.message },
    }), { status: error.statusCode ?? 500 }),
  },
});

mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (...args) => {
      permissionCalls.push(args);
      if (!granted) throw new ForbiddenError("Required permission: 'discharges.create'.");
      return { organizationId: organizationA, userId: authUserA };
    },
  },
});

mock.module(sourceUrl('src/modules/discharges/discharge.service.ts'), {
  namedExports: {
    createDischargeService: async (...args) => {
      serviceCalls.push(args);
      return {
        id: dischargeId,
        admissionId: args[2],
        patientId: 'd5000000-0000-4000-8000-000000000001',
        encounterId: 'd6000000-0000-4000-8000-000000000001',
        dischargedAt: args[3].dischargedAt,
        disposition: args[3].disposition,
      };
    },
  },
});

const { createDischargeHandler } = await import('../src/modules/discharges/discharge.controller.ts');
const { createDischargeSchema } = await import('../src/modules/discharges/discharge.validation.ts');

function reset({ allow = false } = {}) {
  granted = allow;
  permissionCalls = [];
  serviceCalls = [];
}

function postRequest(body) {
  return new Request(`http://127.0.0.1/api/v1/admissions/${admissionId}/discharge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const validBody = {
  dischargedAt: '2026-10-16T11:00:00.000Z',
  disposition: 'synthetic test disposition',
};

test('POST discharge requires discharges.create and does not call the service when denied', async () => {
  reset();

  const response = await createDischargeHandler(postRequest(validBody), admissionId);
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error.code, 'ForbiddenError');
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'discharges.create');
  assert.deepEqual(serviceCalls, []);
});

test('POST discharge forwards trusted organization and actor context, not body identity fields', async () => {
  reset({ allow: true });
  const body = {
    ...validBody,
    organizationId: organizationB,
    userId: authUserB,
    patientId: 'd5000000-0000-4000-8000-000000000099',
    encounterId: 'd6000000-0000-4000-8000-000000000099',
  };

  const response = await createDischargeHandler(postRequest(body), admissionId);
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'discharges.create');
  assert.deepEqual(serviceCalls[0], [organizationA, authUserA, admissionId, body]);
  assert.notEqual(serviceCalls[0][0], body.organizationId);
  assert.notEqual(serviceCalls[0][1], body.userId);
  assert.deepEqual(createDischargeSchema.parse(serviceCalls[0][3]), validBody);
  assert.equal(payload.success, true);
  assert.equal(payload.data.id, dischargeId);
  assert.equal(payload.data.admissionId, admissionId);
});
