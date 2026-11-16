import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const trustedOrganizationId = '10000000-0000-4000-8000-000000000001';
const trustedUserId = '20000000-0000-4000-8000-000000000001';
const attackerOrganizationId = '30000000-0000-4000-8000-000000000001';
const attackerUserId = '40000000-0000-4000-8000-000000000001';
const reportId = '50000000-0000-4000-8000-000000000001';

let authenticatedContext = {
  userId: trustedUserId,
  organizationId: trustedOrganizationId,
  organizationName: 'Synthetic Radiology Organization',
  role: 'synthetic_radiology_tester',
  roleName: 'Synthetic Radiology Tester',
};
let grantedPermissions = new Set();
let permissionChecks = [];
let serviceCalls = [];

const handlers = [
  {
    name: 'notification', handler: 'documentCriticalNotificationHandler', service: 'documentCriticalNotification',
    permission: 'imaging_reports.critical_notify', schema: 'criticalNotificationSchema',
    body: { recipient: 'Synthetic test recipient', contactMethod: 'phone', note: 'Synthetic controller test' },
  },
  {
    name: 'acknowledgement', handler: 'acknowledgeCriticalFindingHandler', service: 'recordCriticalAcknowledgement',
    permission: 'imaging_reports.critical_notify', schema: 'criticalAcknowledgementSchema',
    body: { notificationEventId: '60000000-0000-4000-8000-000000000001', recipient: 'Synthetic test recipient', note: 'Synthetic controller test' },
  },
  {
    name: 'follow-up assignment', handler: 'assignCriticalFollowUpHandler', service: 'assignCriticalFollowUpToSelf',
    permission: 'imaging_reports.follow_up', schema: 'criticalFollowUpAssignmentSchema', body: { dueAt: null },
  },
  {
    name: 'follow-up completion', handler: 'completeCriticalFollowUpHandler', service: 'completeCriticalFollowUp',
    permission: 'imaging_reports.follow_up', schema: 'criticalFollowUpCompletionSchema', body: { note: 'Synthetic controller test' },
  },
  {
    name: 'critical finding resolution', handler: 'resolveCriticalFindingHandler', service: 'documentCriticalFindingResolution',
    permission: 'imaging_reports.follow_up', schema: 'criticalFindingResolutionSchema', body: { note: 'Synthetic controller test' },
  },
];

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

const imagingServiceNames = [
  'cancelImagingOrder', 'correctImagingReport', 'createImagingOrder', 'createImagingReport',
  'createImagingStudy', 'documentCriticalNotification', 'assignCriticalFollowUpToSelf',
  'completeCriticalFollowUp', 'documentCriticalFindingResolution', 'getImagingOrder',
  'getImagingOverview', 'getImagingReport', 'getImagingReportHistory', 'getImagingStudy',
  'markImagingReportCritical', 'markReportPreliminary', 'performImagingOrder',
  'recordCriticalAcknowledgement', 'scheduleImagingOrder', 'searchImagingOrders',
  'searchImagingReports', 'searchImagingStudies', 'startImagingOrder', 'updateImagingOrder',
  'updateImagingReport', 'updateImagingStudy', 'verifyImagingReport',
];

const imagingServiceExports = Object.fromEntries(imagingServiceNames.map((name) => [
  name,
  async (...args) => {
    serviceCalls.push({ name, args });
    return { action: name };
  },
]));

// Keep the production authorization functions and permission service real.
// Only the trusted authentication context and repository reads are synthetic.
mock.module(sourceUrl('src/lib/auth.ts'), {
  namedExports: {
    getAuthContext: async () => authenticatedContext,
  },
});
mock.module(sourceUrl('src/modules/rbac/authorization.repository.ts'), {
  namedExports: {
    userBelongsToOrganization: async (userId, organizationId) => (
      userId === authenticatedContext.userId
      && organizationId === authenticatedContext.organizationId
    ),
    checkUserPermission: async (userId, organizationId, permission) => {
      permissionChecks.push({ userId, organizationId, permission });
      if (userId !== authenticatedContext.userId
        || organizationId !== authenticatedContext.organizationId
        || !grantedPermissions.has(permission)) return [];
      return [{ role_id: 'synthetic-role' }];
    },
  },
});
mock.module(sourceUrl('src/modules/imaging-workflow/imaging-workflow.service.ts'), {
  namedExports: imagingServiceExports,
});
// The response wrapper is isolated so handler outcomes can be asserted without
// booting Next; requirePermission and checkPermissionService remain real.
mock.module(sourceUrl('src/lib/response.ts'), {
  namedExports: {
    successResponse: (data, status = 200) => new Response(JSON.stringify({ success: true, data }), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
    errorResponse: (error) => new Response(JSON.stringify({
      success: false,
      error: { message: error.message, code: error.name },
    }), {
      status: error.statusCode ?? 500,
      headers: { 'content-type': 'application/json' },
    }),
  },
});

const controller = await import('../src/modules/imaging-workflow/imaging-workflow.controller.ts');
const validation = await import('../src/modules/imaging-workflow/imaging-workflow.validation.ts');

function makeRequest(body) {
  return new Request(`http://127.0.0.1/api/v1/imaging-reports/${reportId}/critical-action`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer synthetic-token-not-verified-by-this-controller-test',
      'content-type': 'application/json',
      'x-organization-id': attackerOrganizationId,
    },
    body: JSON.stringify(body),
  });
}

function reset(permissionSet = []) {
  grantedPermissions = new Set(permissionSet);
  permissionChecks = [];
  serviceCalls = [];
}

test('each critical-finding handler authorizes with its permission and passes trusted scope to its service', async (t) => {
  for (const action of handlers) {
    await t.test(action.name, async () => {
      reset([action.permission]);
      const response = await controller[action.handler](makeRequest(action.body), reportId);
      const payload = await response.json();

      assert.equal(response.status, 200);
      assert.equal(payload.success, true);
      assert.deepEqual(permissionChecks, [{
        userId: trustedUserId,
        organizationId: trustedOrganizationId,
        permission: action.permission,
      }]);
      assert.equal(serviceCalls.length, 1);
      assert.equal(serviceCalls[0].name, action.service);
      assert.equal(serviceCalls[0].args[0], trustedOrganizationId);
      assert.equal(serviceCalls[0].args[1], trustedUserId);
      assert.equal(serviceCalls[0].args[2], reportId);
      assert.deepEqual(serviceCalls[0].args[3], action.body);
      assert.equal(Object.hasOwn(serviceCalls[0].args[3], 'organizationId'), false);
      assert.equal(Object.hasOwn(serviceCalls[0].args[3], 'userId'), false);
      assert.equal(validation[action.schema].safeParse({
        ...action.body,
        organizationId: attackerOrganizationId,
        userId: attackerUserId,
      }).success, false, 'the service input schema rejects caller-supplied identity fields');
    });
  }
});

test('each critical-finding handler returns 403 and skips its service when permission is missing', async (t) => {
  for (const action of handlers) {
    await t.test(action.name, async () => {
      reset();
      const response = await controller[action.handler](makeRequest(action.body), reportId);
      const payload = await response.json();

      assert.equal(response.status, 403);
      assert.equal(payload.success, false);
      assert.equal(payload.error.code, 'ForbiddenError');
      assert.match(payload.error.message, new RegExp(action.permission.replaceAll('.', '\\.')));
      assert.deepEqual(permissionChecks, [{
        userId: trustedUserId,
        organizationId: trustedOrganizationId,
        permission: action.permission,
      }]);
      assert.deepEqual(serviceCalls, []);
    });
  }
});
