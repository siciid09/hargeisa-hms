import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationA = 'e1000000-0000-4000-8000-000000000001';
const organizationB = 'e1000000-0000-4000-8000-000000000002';
const authUserA = 'e2000000-0000-4000-8000-000000000001';
const authUserB = 'e2000000-0000-4000-8000-000000000002';
const encounterId = 'e3000000-0000-4000-8000-000000000001';
const patientId = 'e4000000-0000-4000-8000-000000000001';
const admissionId = 'e5000000-0000-4000-8000-000000000001';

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
      if (!granted) throw new ForbiddenError("Required permission: 'admissions.create'.");
      return { organizationId: organizationA, userId: authUserA };
    },
  },
});

mock.module(sourceUrl('src/modules/admissions/admission.service.ts'), {
  namedExports: {
    createAdmissionService: async (...args) => {
      serviceCalls.push(args);
      return {
        id: admissionId,
        encounterId: args[2].encounterId,
        patientId: args[2].patientId,
        admissionNumber: 'SYN-ADM-CONTROLLER-001',
        status: 'admitted',
      };
    },
  },
});

const { createAdmissionHandler } = await import('../src/modules/admissions/admission.controller.ts');
const { createAdmissionSchema } = await import('../src/modules/admissions/admission.validation.ts');

function reset({ allow = false } = {}) {
  granted = allow;
  permissionCalls = [];
  serviceCalls = [];
}

function postRequest(body, key = 'controller-test-key') {
  const headers = { 'content-type': 'application/json' };
  if (key !== null) headers['Idempotency-Key'] = key;
  return new Request('http://127.0.0.1/api/v1/admissions', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

const validBody = {
  encounterId,
  patientId,
  admissionType: 'synthetic test admission',
  admissionReason: 'AUTOMATED TEST FIXTURE ONLY',
  admittedAt: '2026-10-16T09:00:00.000Z',
};

test('POST admission requires admissions.create and does not call the service when denied', async () => {
  reset();

  const response = await createAdmissionHandler(postRequest(validBody));
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error.code, 'ForbiddenError');
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'admissions.create');
  assert.deepEqual(serviceCalls, []);
});

test('POST admission forwards trusted organization and actor context instead of body identity fields', async () => {
  reset({ allow: true });
  const body = { ...validBody, organizationId: organizationB, userId: authUserB };

  const response = await createAdmissionHandler(postRequest(body));
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'admissions.create');
  assert.deepEqual(serviceCalls[0], [organizationA, authUserA, body, 'controller-test-key']);
  assert.notEqual(serviceCalls[0][0], body.organizationId);
  assert.notEqual(serviceCalls[0][1], body.userId);
  assert.deepEqual(createAdmissionSchema.parse(serviceCalls[0][2]), validBody);
  assert.equal(payload.success, true);
  assert.equal(payload.data.id, admissionId);
  assert.equal(payload.data.status, 'admitted');
});

test('POST admission requires a valid idempotency key after authorization', async () => {
  reset({ allow: true });

  const response = await createAdmissionHandler(postRequest(validBody, null));
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.error.code, 'ValidationError');
  assert.deepEqual(serviceCalls, []);
});
