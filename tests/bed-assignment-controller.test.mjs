import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationA = 'a1000000-0000-4000-8000-000000000001';
const organizationB = 'a1000000-0000-4000-8000-000000000002';
const authUserA = 'a2000000-0000-4000-8000-000000000001';
const authUserB = 'a2000000-0000-4000-8000-000000000002';
const admissionId = 'a3000000-0000-4000-8000-000000000001';
const bedId = 'a4000000-0000-4000-8000-000000000001';
const assignmentId = 'a5000000-0000-4000-8000-000000000001';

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
      if (!granted) throw new ForbiddenError("Required permission: 'bed_assignments.create'.");
      return { organizationId: organizationA, userId: authUserA };
    },
  },
});

mock.module(sourceUrl('src/modules/bed-assignments/bed-assignment.service.ts'), {
  namedExports: {
    createBedAssignmentService: async (...args) => {
      serviceCalls.push(args);
      return {
        id: assignmentId,
        admissionId: args[2],
        patientId: 'a6000000-0000-4000-8000-000000000001',
        bedId: args[3].bedId,
        assignedByStaffId: 'a7000000-0000-4000-8000-000000000001',
        startsAt: '2026-10-16T09:00:00.000Z',
        endsAt: null,
        status: 'active',
        reasonForChange: args[3].reasonForChange ?? null,
        metadata: {},
      };
    },
  },
});

const { createBedAssignmentHandler } = await import('../src/modules/bed-assignments/bed-assignment.controller.ts');
const { createBedAssignmentSchema } = await import('../src/modules/bed-assignments/bed-assignment.validation.ts');

function reset({ allow = false } = {}) {
  granted = allow;
  permissionCalls = [];
  serviceCalls = [];
}

function postRequest(body) {
  return new Request(`http://127.0.0.1/api/v1/admissions/${admissionId}/bed-assignments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST bed assignment requires bed_assignments.create and never calls the service when denied', async () => {
  reset();

  const response = await createBedAssignmentHandler(postRequest({ bedId }), admissionId);
  const payload = await response.json();

  assert.equal(response.status, 403);
  assert.equal(payload.error.code, 'ForbiddenError');
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'bed_assignments.create');
  assert.deepEqual(serviceCalls, []);
});

test('POST bed assignment forwards trusted server identity, not body identity, to the service', async () => {
  reset({ allow: true });
  const body = {
    bedId,
    reasonForChange: 'Synthetic controller contract test',
    organizationId: organizationB,
    userId: authUserB,
  };

  const response = await createBedAssignmentHandler(postRequest(body), admissionId);
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.equal(permissionCalls.length, 1);
  assert.equal(permissionCalls[0][1], 'bed_assignments.create');
  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0], [organizationA, authUserA, admissionId, body]);
  assert.notEqual(serviceCalls[0][0], body.organizationId);
  assert.notEqual(serviceCalls[0][1], body.userId);
  assert.deepEqual(createBedAssignmentSchema.parse(serviceCalls[0][3]), {
    bedId,
    reasonForChange: 'Synthetic controller contract test',
  });
  assert.equal(payload.success, true);
  assert.equal(payload.data.id, assignmentId);
  assert.equal(payload.data.admissionId, admissionId);
});
