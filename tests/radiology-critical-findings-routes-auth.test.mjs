import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, mock, test } from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const trustedOrganizationId = '10000000-0000-4000-8000-000000000001';
const attackerOrganizationId = '30000000-0000-4000-8000-000000000001';
const trustedUserId = '20000000-0000-4000-8000-000000000001';
const attackerUserId = '40000000-0000-4000-8000-000000000001';
const reportId = '50000000-0000-4000-8000-000000000001';
const notificationEventId = '60000000-0000-4000-8000-000000000001';
const signingKeyId = 'radiology-local-test-key';

const actions = [
  {
    name: 'critical notification',
    route: '../src/app/api/v1/imaging-reports/[imagingReportId]/critical/notify/route.ts',
    permission: 'imaging_reports.critical_notify',
    service: 'documentCriticalNotification',
    schema: 'criticalNotificationSchema',
    body: { recipient: 'Synthetic recipient', contactMethod: 'phone', note: 'Synthetic route test' },
  },
  {
    name: 'critical acknowledgement',
    route: '../src/app/api/v1/imaging-reports/[imagingReportId]/critical/acknowledge/route.ts',
    permission: 'imaging_reports.critical_notify',
    service: 'recordCriticalAcknowledgement',
    schema: 'criticalAcknowledgementSchema',
    body: { notificationEventId, recipient: 'Synthetic recipient', note: 'Synthetic route test' },
  },
  {
    name: 'follow-up assignment',
    route: '../src/app/api/v1/imaging-reports/[imagingReportId]/critical/follow-up/assign/route.ts',
    permission: 'imaging_reports.follow_up',
    service: 'assignCriticalFollowUpToSelf',
    schema: 'criticalFollowUpAssignmentSchema',
    body: { dueAt: null },
  },
  {
    name: 'follow-up completion',
    route: '../src/app/api/v1/imaging-reports/[imagingReportId]/critical/follow-up/complete/route.ts',
    permission: 'imaging_reports.follow_up',
    service: 'completeCriticalFollowUp',
    schema: 'criticalFollowUpCompletionSchema',
    body: { note: 'Synthetic route test' },
  },
  {
    name: 'critical finding resolution',
    route: '../src/app/api/v1/imaging-reports/[imagingReportId]/critical/resolve/route.ts',
    permission: 'imaging_reports.follow_up',
    service: 'documentCriticalFindingResolution',
    schema: 'criticalFindingResolutionSchema',
    body: { note: 'Synthetic route test' },
  },
];

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

const databaseQueries = [];
const serviceCalls = [];
let grantedPermissions = new Set();
let authContextRows = [];
let organizationWidePermissionCodes = [];

const localServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = {
  ...await exportJWK(publicKey),
  kid: signingKeyId,
  alg: 'ES256',
  use: 'sig',
};

await new Promise((resolve, reject) => {
  localServer.once('error', reject);
  localServer.listen(0, '127.0.0.1', resolve);
});
after(async () => {
  await new Promise((resolve, reject) => localServer.close((error) => error ? reject(error) : resolve()));
});

const localJwksBase = `http://127.0.0.1:${localServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

const { ValidationError } = await import('../src/lib/errors.ts');
const validation = await import('../src/modules/imaging-workflow/imaging-workflow.validation.ts');

async function query(sql, params = []) {
  databaseQueries.push({ sql, params });

  if (sql.includes('o.name AS organization_name')) {
    const [authUserId, requestedOrganizationId] = params;
    if (authUserId !== trustedUserId
      || (requestedOrganizationId !== null && requestedOrganizationId !== trustedOrganizationId)) {
      return { rows: [] };
    }
    return {
      rows: [{
        organization_id: trustedOrganizationId,
        organization_name: 'Synthetic Radiology Organization',
        role_code: 'synthetic_radiology_tester',
        role_name: 'Synthetic Radiology Tester',
      }],
    };
  }

  if (sql.includes('p.code AS permission_code')
    && sql.includes('LEFT JOIN hms.role_permissions rp')
    && sql.includes('FROM hms.app_users u')) {
    return { rows: authContextRows };
  }

  if (sql.includes('FROM hms.staff_department_assignments sa')) return { rows: [] };

  if (sql.includes('ur.facility_id IS NULL')
    && sql.includes('ur.department_id IS NULL')
    && sql.includes('ORDER BY p.code')) {
    return { rows: organizationWidePermissionCodes.map((code) => ({ code })) };
  }

  if (sql.includes('SELECT\n      1\n    FROM hms.app_users u') && sql.includes('AND s.organization_id = $2')) {
    return params[0] === trustedUserId && params[1] === trustedOrganizationId
      ? { rows: [{ '?column?': 1 }] }
      : { rows: [] };
  }

  if (sql.includes('p.code = $3') && sql.includes('FROM hms.app_users u')) {
    const [authUserId, organizationId, permission] = params;
    return authUserId === trustedUserId
      && organizationId === trustedOrganizationId
      && grantedPermissions.has(permission)
      ? { rows: [{ role_id: 'synthetic-role' }] }
      : { rows: [] };
  }

  throw new Error('Unexpected database query in database-free Radiology route test.');
}

mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: { query },
});

const serviceExports = {};
const serviceNames = [
  'cancelImagingOrder', 'correctImagingReport', 'createImagingOrder', 'createImagingReport',
  'createImagingStudy', 'documentCriticalNotification', 'assignCriticalFollowUpToSelf',
  'completeCriticalFollowUp', 'documentCriticalFindingResolution', 'getImagingOrder',
  'getImagingOverview', 'getImagingReport', 'getImagingReportHistory', 'getImagingStudy',
  'markImagingReportCritical', 'markReportPreliminary', 'performImagingOrder',
  'recordCriticalAcknowledgement', 'scheduleImagingOrder', 'searchImagingOrders',
  'searchImagingReports', 'searchImagingStudies', 'startImagingOrder', 'updateImagingOrder',
  'updateImagingReport', 'updateImagingStudy', 'verifyImagingReport',
];

for (const name of serviceNames) {
  serviceExports[name] = async (...args) => {
    if (name === 'documentCriticalNotification'
      || name === 'recordCriticalAcknowledgement'
      || name === 'assignCriticalFollowUpToSelf'
      || name === 'completeCriticalFollowUp'
      || name === 'documentCriticalFindingResolution') {
      const action = actions.find((item) => item.service === name);
      const parsed = validation[action.schema].safeParse(args[3]);
      serviceCalls.push({ name, args });
      if (!parsed.success) throw new ValidationError(`Invalid synthetic ${action.name} payload.`);
      const data = { synthetic: true, action: name, reportId: args[2] };
      return data;
    }
    throw new Error(`Unexpected imaging service invocation: ${name}`);
  };
}

mock.module(sourceUrl('src/modules/imaging-workflow/imaging-workflow.service.ts'), {
  namedExports: serviceExports,
});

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

const routeHandlers = new Map();
for (const action of actions) {
  routeHandlers.set(action.name, await import(action.route));
}
const authContextRoute = await import('../src/app/api/v1/auth/context/route.ts');

function reset(permissions = [], { contextRows = [], organizationWideCodes = [] } = {}) {
  grantedPermissions = new Set(permissions);
  authContextRows = contextRows;
  organizationWidePermissionCodes = organizationWideCodes;
  databaseQueries.length = 0;
  serviceCalls.length = 0;
}

async function token() {
  return new SignJWT({ organizationId: attackerOrganizationId, userId: attackerUserId })
    .setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
    .setIssuer(`${localJwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(trustedUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function invoke(action, { body = action.body, organizationHeader } = {}) {
  const headers = {
    authorization: `Bearer ${await token()}`,
    'content-type': 'application/json',
  };
  if (organizationHeader) headers['x-organization-id'] = organizationHeader;
  const request = new Request(`http://127.0.0.1/api/v1/imaging-reports/${reportId}/critical/test`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const route = routeHandlers.get(action.name);
  return route.POST(request, { params: Promise.resolve({ imagingReportId: reportId }) });
}

async function invokeAuthContext() {
  return authContextRoute.GET(new Request('http://127.0.0.1/api/v1/auth/context', {
    method: 'GET',
    headers: { authorization: `Bearer ${await token()}` },
  }));
}

function authContextRow(permissionCode) {
  return {
    app_user_id: '70000000-0000-4000-8000-000000000001',
    username: 'synthetic-radiology-tester',
    email: null,
    phone: null,
    status: 'active',
    metadata: {},
    role_id: '80000000-0000-4000-8000-000000000001',
    role_code: 'synthetic-radiology-tester',
    role_name: 'Synthetic Radiology Tester',
    permission_code: permissionCode,
  };
}

test('auth context preserves the legacy permission union while excluding a scoped-only follow-up grant from organization-wide permissions', async () => {
  reset([], {
    contextRows: [authContextRow('imaging_reports.follow_up'), authContextRow('imaging_reports.read')],
    organizationWideCodes: ['imaging_reports.read'],
  });
  const response = await invokeAuthContext();
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.data.permissions, ['imaging_reports.follow_up', 'imaging_reports.read']);
  assert.deepEqual(payload.data.organizationWidePermissions, ['imaging_reports.read']);
  const unscopedQuery = databaseQueries.find(({ sql }) => sql.includes('ORDER BY p.code'));
  assert.ok(unscopedQuery);
  assert.match(unscopedQuery.sql, /ur\.facility_id IS NULL/);
  assert.match(unscopedQuery.sql, /ur\.department_id IS NULL/);
  assert.deepEqual(unscopedQuery.params, [trustedUserId, trustedOrganizationId]);
});

test('auth context includes follow-up when an active organization-wide assignment grants it', async () => {
  reset([], {
    contextRows: [authContextRow('imaging_reports.follow_up')],
    organizationWideCodes: ['imaging_reports.follow_up'],
  });
  const response = await invokeAuthContext();
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.data.permissions, ['imaging_reports.follow_up']);
  assert.deepEqual(payload.data.organizationWidePermissions, ['imaging_reports.follow_up']);
});

test('auth context returns empty permission lists when no active user context row exists', async () => {
  reset([], { contextRows: [], organizationWideCodes: ['imaging_reports.follow_up'] });
  const response = await invokeAuthContext();
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.data.user, null);
  assert.deepEqual(payload.data.permissions, []);
  assert.deepEqual(payload.data.organizationWidePermissions, []);
  assert.equal(databaseQueries.some(({ sql }) => sql.includes('ORDER BY p.code')), false);
});

for (const action of actions) {
  test(`${action.name} route authenticates a local ES256 JWT and returns its authorized service response`, async () => {
    reset([action.permission]);
    const response = await invoke(action);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload, {
      success: true,
      data: { synthetic: true, action: action.service, reportId },
    });
    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].name, action.service);
    assert.deepEqual(serviceCalls[0].args, [trustedOrganizationId, trustedUserId, reportId, action.body]);
    assert.ok(databaseQueries.some(({ sql, params }) => sql.includes('o.name AS organization_name')
      && params[0] === trustedUserId && params[1] === null));
    assert.ok(databaseQueries.some(({ sql, params }) => sql.includes('p.code = $3')
      && params[0] === trustedUserId
      && params[1] === trustedOrganizationId
      && params[2] === action.permission));
  });
}

for (const action of actions) {
  test(`${action.name} route returns 403 without its permission and does not invoke the service`, async () => {
    reset();
    const response = await invoke(action);
    const payload = await response.json();

    assert.equal(response.status, 403);
    assert.equal(payload.success, false);
    assert.equal(payload.error.code, 'ForbiddenError');
    assert.match(payload.error.message, new RegExp(action.permission.replaceAll('.', '\\.')));
    assert.equal(serviceCalls.length, 0);
    assert.ok(databaseQueries.some(({ sql, params }) => sql.includes('p.code = $3')
      && params[2] === action.permission));
  });
}

for (const action of actions) {
  test(`${action.name} route rejects a hostile organization header before authorization or service execution`, async () => {
    reset([action.permission]);
    const response = await invoke(action, { organizationHeader: attackerOrganizationId });
    const payload = await response.json();

    assert.equal(response.status, 401);
    assert.equal(payload.success, false);
    assert.equal(payload.error.code, 'UnauthorizedError');
    assert.equal(serviceCalls.length, 0);
    assert.equal(databaseQueries.length, 1);
    assert.equal(databaseQueries[0].params[0], trustedUserId);
    assert.equal(databaseQueries[0].params[1], attackerOrganizationId);
  });
}

for (const action of actions) {
  test(`${action.name} route keeps JWT identity authoritative and rejects body-supplied identity fields`, async () => {
    reset([action.permission]);
    const response = await invoke(action, {
      body: { ...action.body, organizationId: attackerOrganizationId, userId: attackerUserId },
    });
    const payload = await response.json();

    assert.equal(response.status, 400);
    assert.equal(payload.success, false);
    assert.equal(payload.error.code, 'ValidationError');
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0].args.slice(0, 3), [trustedOrganizationId, trustedUserId, reportId]);
    assert.equal(validation[action.schema].safeParse({
      ...action.body,
      organizationId: attackerOrganizationId,
      userId: attackerUserId,
    }).success, false);
  });
}
