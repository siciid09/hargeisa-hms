/* eslint-disable @typescript-eslint/no-require-imports */
// Disposable-project-only authenticated HTTP security verification.
// Refuses to run unless all Supabase and PostgreSQL routes match the test project.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('pg');
const { createRequire } = require('node:module');

const projectRef = 'kncrcyvzyqyzgcsdaoeh';
const orgA = 'a0000000-0000-4000-8000-000000000001';
const orgB = 'a0000000-0000-4000-8000-000000000002';
const patientA = 'a2000000-0000-4000-8000-000000000001';
const encounterA = 'a3000000-0000-4000-8000-000000000001';
const facilityA = 'a1000000-0000-4000-8000-000000000001';
const departmentA = facilityA;
const testA = 'ab000000-0000-4000-8000-000000000004';
const testB = 'ab000000-0000-4000-8000-000000000001';
const orderA = 'b1000000-0000-4000-8000-000000000003';
const orderB = 'b1000000-0000-4000-8000-000000000002';
const specimenA = 'b2000000-0000-4000-8000-000000000003';
const specimenB = 'b2000000-0000-4000-8000-000000000002';
const resultA = 'b3000000-0000-4000-8000-000000000003';
const resultB = 'b3000000-0000-4000-8000-000000000002';
const workflowCodes = [
  'lab_orders.submit', 'specimens.process', 'specimens.reject',
  'lab_results.verify', 'lab_results.correct', 'lab_results.critical_notify',
];
let activeDatabase = null;
let activeNextApp = null;
let activeServer = null;

function readEnvFile() {
  const values = new Map();
  for (const line of fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith('#')) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values.set(match[1], value);
  }
  return values;
}

function decodeJwtPayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

function safeError(error) {
  const message = String(error?.message ?? error)
    .replace(/(?:postgres(?:ql)?:\/\/)[^\s"']+/gi, '[redacted connection string]')
    .replace(/(?:Bearer\s+)[^\s"']+/gi, 'Bearer [redacted]');
  return { name: error?.name ?? 'Error', code: error?.code ?? null, message: message.slice(0, 300) };
}

async function main() {
  const report = {
    generatedAt: new Date().toISOString(),
    projectRef,
    environment: 'disposable Supabase project only',
    checks: [],
    roleGrantSnapshot: null,
    status: 'RUNNING',
  };
  const check = (name, passed, detail = undefined) => {
    report.checks.push({ name, passed: Boolean(passed), ...(detail ? { detail } : {}) });
    if (!passed) console.error(`FAIL ${name}${detail ? `: ${JSON.stringify(detail)}` : ''}`);
  };
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const env = readEnvFile();
  const supabaseUrl = env.get('SUPABASE_URL') || env.get('NEXT_PUBLIC_SUPABASE_URL');
  const anonKey = env.get('SUPABASE_ANON_KEY') || env.get('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const rawDatabaseUrl = env.get('TEST_DATABASE_URL') || env.get('DATABASE_URL');
  assert(supabaseUrl && anonKey && rawDatabaseUrl, 'Required disposable Supabase URL, anon key, or database URL is absent.');
  const productionDatabaseUrl = env.get('PRODUCTION_DATABASE_URL');
  assert(productionDatabaseUrl, 'PRODUCTION_DATABASE_URL is absent; production/disposable separation cannot be checked.');
  const caSetting = env.get('PRODUCTION_DB_CA_FILE');
  assert(caSetting, 'PRODUCTION_DB_CA_FILE is absent; verified PostgreSQL TLS cannot be configured.');
  const caPath = path.resolve(process.cwd(), caSetting);
  const ca = fs.readFileSync(caPath, 'utf8');
  assert(ca.includes('-----BEGIN CERTIFICATE-----'), 'Configured PostgreSQL CA file is not a readable PEM certificate.');
  const expectedSupabaseUrl = `https://${projectRef}.supabase.co`;
  for (const key of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']) {
    const configured = env.get(key);
    if (configured) assert(new URL(configured).origin === expectedSupabaseUrl, `${key} does not point at the authorized disposable project.`);
  }
  assert(new URL(supabaseUrl).origin === expectedSupabaseUrl, 'Resolved Supabase URL does not match the authorized disposable project.');
  const databaseUrl = new URL(rawDatabaseUrl);
  const productionUrl = new URL(productionDatabaseUrl);
  assert(databaseUrl.hostname === 'aws-1-eu-west-1.pooler.supabase.com', 'Database hostname is not the authorized disposable pooler.');
  assert(decodeURIComponent(databaseUrl.username) === `postgres.${projectRef}`, 'Database username is not scoped to the authorized disposable project.');
  assert(databaseUrl.pathname === '/postgres', 'Database name is not postgres.');
  assert(productionUrl.hostname !== databaseUrl.hostname || decodeURIComponent(productionUrl.username) !== decodeURIComponent(databaseUrl.username), 'Production and disposable database routes must be distinct.');
  const anonClaims = decodeJwtPayload(anonKey);
  assert(anonClaims.ref === projectRef && anonClaims.role === 'anon', 'Supabase anon key is not for the authorized disposable project.');

  const directDatabaseUrl = new URL(databaseUrl.href);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directDatabaseUrl.searchParams.delete(key);
  const appDatabaseUrl = new URL(directDatabaseUrl.href);
  appDatabaseUrl.searchParams.set('sslmode', 'verify-full');
  appDatabaseUrl.searchParams.set('sslrootcert', caPath);
  process.env.NODE_ENV = 'production';
  process.env.SUPABASE_URL = expectedSupabaseUrl;
  process.env.NEXT_PUBLIC_SUPABASE_URL = expectedSupabaseUrl;
  process.env.SUPABASE_ANON_KEY = anonKey;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anonKey;
  process.env.DATABASE_URL = appDatabaseUrl.href;

  const db = new Client({
    connectionString: directDatabaseUrl.href,
    ssl: { ca, rejectUnauthorized: true, servername: databaseUrl.hostname },
    connectionTimeoutMillis: 15000,
  });
  activeDatabase = db;
  await db.connect();
  const dbIdentity = await db.query('SELECT current_database() AS database,current_user AS role');
  assert(dbIdentity.rows[0].database === 'postgres' && dbIdentity.rows[0].role === 'postgres', 'Connected database role identity was unexpected.');
  report.databaseIdentity = { database: dbIdentity.rows[0].database, role: dbIdentity.rows[0].role, pooler: databaseUrl.hostname };

  const readRlsSnapshot = async () => {
    const result = await db.query(`SELECT
      count(*) FILTER (WHERE c.relkind='r')::int AS "hmsTableCount",
      count(*) FILTER (WHERE c.relkind='r' AND c.relrowsecurity)::int AS "rlsEnabledTableCount",
      count(*) FILTER (WHERE c.relkind='r' AND c.relforcerowsecurity)::int AS "rlsForcedTableCount",
      (SELECT count(*)::int FROM pg_policy p JOIN pg_class pc ON pc.oid=p.polrelid JOIN pg_namespace pn ON pn.oid=pc.relnamespace WHERE pn.nspname='hms') AS "policyCount",
      (SELECT r.rolsuper FROM pg_roles r WHERE r.rolname=current_user) AS "currentRoleIsSuperuser",
      (SELECT r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user) AS "currentRoleBypassesRls"
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms'`);
    return result.rows[0];
  };
  report.databaseSecurity = await readRlsSnapshot();
  if (process.argv.includes('--rls-only')) {
    console.log(JSON.stringify({ projectRef, databaseIdentity: report.databaseIdentity, databaseSecurity: report.databaseSecurity }));
    await db.end();
    process.exit(0);
  }

  const workflowGrantState = async () => {
    const rows = await db.query(`SELECT p.code,r.organization_id,r.code AS role_code,count(rp.role_id)::int AS grants
      FROM hms.permissions p LEFT JOIN hms.role_permissions rp ON rp.permission_id=p.id
      LEFT JOIN hms.roles r ON r.id=rp.role_id WHERE p.code=ANY($1::text[])
      GROUP BY p.code,r.organization_id,r.code ORDER BY p.code,r.organization_id,r.code`, [workflowCodes]);
    return rows.rows;
  };
  const fullLaboratoryGrantState = async () => {
    const rows = await db.query(`SELECT p.code,r.organization_id,r.code AS role_code
      FROM hms.permissions p JOIN hms.role_permissions rp ON rp.permission_id=p.id
      JOIN hms.roles r ON r.id=rp.role_id WHERE p.code LIKE 'lab_%' OR p.code LIKE 'specimens.%'
      ORDER BY p.code,r.organization_id,r.code`);
    return rows.rows;
  };
  const workflowBefore = await workflowGrantState();
  const allGrantsBefore = await fullLaboratoryGrantState();
  assert(workflowBefore.length === workflowCodes.length && workflowBefore.every((row) => row.grants === 0), `Fixture must expose the six workflow permissions with zero role grants; observed ${JSON.stringify(workflowBefore)}.`);
  report.roleGrantSnapshot = { workflowPermissionCodes: workflowCodes, workflowRoleGrantCountBefore: 0, fullLaboratoryGrantRowsBefore: allGrantsBefore.length };

  const settingsResponse = await fetch(`${expectedSupabaseUrl}/auth/v1/settings`, { headers: { apikey: anonKey } });
  assert(settingsResponse.ok, 'Could not read disposable Auth settings.');
  const settings = await settingsResponse.json();
  check('disposable Auth email autoconfirm enabled', settings.mailer_autoconfirm === true);
  assert(settings.mailer_autoconfirm === true, 'Email autoconfirm is not enabled on the disposable project.');

  const nextModule = createRequire(path.join(process.cwd(), 'package.json'))('next');
  const nextApp = nextModule({ dev: false, dir: process.cwd(), quiet: true });
  activeNextApp = nextApp;
  await nextApp.prepare();
  const server = http.createServer(nextApp.getRequestHandler());
  activeServer = server;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const api = async (route, { method = 'GET', token, organizationId, body } = {}) => {
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (organizationId) headers['x-organization-id'] = organizationId;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${baseUrl}${route}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    let payload = null;
    try { payload = await response.json(); } catch (_) {}
    return { status: response.status, payload };
  };
  const expect = (name, response, accepted) => check(name, accepted.includes(response.status), { status: response.status, code: response.payload?.error?.code ?? null });
  const data = (response, name) => { assert(response.payload?.success && response.payload.data, `${name} did not return a successful data payload.`); return response.payload.data; };

  const roleAccounts = [
    ['admin_a', 'synthetic_admin_a', orgA, 'admin'],
    ['doctor_a', 'synthetic_doctor_a', orgA, 'doctor'],
    ['nurse_a', 'synthetic_nurse_a', orgA, 'nurse'],
    ['lab_b', 'synthetic_lab_b', orgB, 'lab_technician'],
    ['verifier_b', 'synthetic_verifier_b', orgB, 'lab_verifier'],
    ['unauthorized_b', 'synthetic_unauthorized_b', orgB, 'unauthorized'],
  ];
  const accounts = new Map();
  const signup = async (label) => {
    const email = `phase6-${label}-${crypto.randomUUID()}@example.invalid`;
    const password = crypto.randomBytes(36).toString('base64url');
    const response = await fetch(`${expectedSupabaseUrl}/auth/v1/signup`, {
      method: 'POST', headers: { apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, data: { full_name: `Synthetic ${label}`, organizationId: orgB, role: 'superadmin', permissions: ['*'] } }),
    });
    const result = await response.json();
    assert(response.ok && result.user?.id, 'Synthetic Auth signup failed; no credential data will be logged.');
    assert(result.user.email_confirmed_at || result.user.confirmed_at, 'Synthetic Auth identity was not auto-confirmed.');
    accounts.set(label, { email, password, authUserId: result.user.id });
  };
  for (const [label] of roleAccounts) await signup(label);
  await signup('no_org');

  await db.query('BEGIN');
  try {
    for (const [label, username] of roleAccounts) {
      const account = accounts.get(label);
      const updated = await db.query(`UPDATE hms.app_users SET auth_user_id=$2,email=$3,updated_at=now()
        WHERE username=$1 RETURNING id`, [username, account.authUserId, account.email]);
      assert(updated.rowCount === 1, `Expected one synthetic fixture app_user row for ${username}.`);
      account.appUserId = updated.rows[0].id;
    }
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }

  for (const [label, username, expectedOrg, expectedRole] of roleAccounts) {
    const account = accounts.get(label);
    const login = await api('/api/v1/auth/login', { method: 'POST', body: { identifier: account.email, password: account.password } });
    expect(`Auth login ${label}`, login, [200]);
    account.session = data(login, `Auth login ${label}`);
    assert(account.session.userId === account.authUserId && account.session.accessToken && account.session.refreshToken, `Login identity/session mismatch for ${label}.`);
    const claims = decodeJwtPayload(account.session.accessToken);
    assert(claims.sub === account.authUserId && claims.iss === `${expectedSupabaseUrl}/auth/v1` && claims.aud === 'authenticated' && claims.exp > Math.floor(Date.now() / 1000), `JWT claims were invalid for ${label}.`);
    assert(claims.user_metadata?.role === 'superadmin' && claims.user_metadata?.organizationId === orgB, 'The malicious synthetic JWT metadata setup was not present.');
    const context = await api('/api/v1/auth/context', { token: account.session.accessToken });
    expect(`JWT database context ${label}`, context, [200]);
    const contextData = data(context, `JWT database context ${label}`);
    assert(contextData.organizationId === expectedOrg && contextData.role.code === expectedRole, `Context did not resolve database membership for ${label}.`);
    const me = await api('/api/v1/auth/me', { token: account.session.accessToken });
    expect(`Auth current user ${label}`, me, [200]);
    assert(data(me, `Auth current user ${label}`).userId === account.authUserId, `Current-user subject mismatch for ${label}.`);
    account.context = contextData;
  }
  check('JWT identity and database-resolved tenant/role override hostile metadata', roleAccounts.every(([label, , expectedOrg, expectedRole]) => {
    const context = accounts.get(label).context;
    return context.organizationId === expectedOrg && context.role.code === expectedRole;
  }));

  const admin = accounts.get('admin_a');
  const adminToken = admin.session.accessToken;
  const unauth = await api('/api/v1/auth/context');
  expect('missing bearer token rejected', unauth, [401]);
  const tampered = adminToken.split('.');
  const sig = tampered[2];
  tampered[2] = `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
  expect('ES256 signature tampering rejected', await api('/api/v1/auth/context', { token: tampered.join('.') }), [401]);
  const algNone = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${adminToken.split('.')[1]}.`;
  expect('unsigned JWT rejected', await api('/api/v1/auth/context', { token: algNone }), [401]);
  expect('organization header cannot switch tenant', await api('/api/v1/auth/context', { token: adminToken, organizationId: orgB }), [401]);

  const noOrgLogin = await api('/api/v1/auth/login', { method: 'POST', body: { identifier: accounts.get('no_org').email, password: accounts.get('no_org').password } });
  expect('Auth login for user with no HMS role', noOrgLogin, [200]);
  accounts.get('no_org').session = data(noOrgLogin, 'no-org login');
  expect('user without organization membership rejected by HMS', await api('/api/v1/auth/context', { token: accounts.get('no_org').session.accessToken }), [401]);

  const routes = [
    ['catalog', '/api/v1/lab-test-catalog'], ['orders', '/api/v1/lab-orders'],
    ['specimens', '/api/v1/specimens'], ['results', '/api/v1/lab-results'],
    ['result items', '/api/v1/lab-result-items'],
  ];
  const roleRouteExpected = {
    admin_a: [200, 200, 200, 200, 403],
    doctor_a: [403, 403, 403, 403, 403],
    nurse_a: [403, 403, 403, 403, 403],
    lab_b: [200, 200, 200, 200, 403],
    verifier_b: [200, 200, 200, 200, 403],
    unauthorized_b: [403, 403, 403, 403, 403],
  };
  for (const [label] of roleAccounts) {
    const account = accounts.get(label);
    const matrix = roleRouteExpected[label];
    for (let i = 0; i < routes.length; i++) {
      const [resource, route] = routes[i];
      expect(`RBAC ${label} ${resource} list`, await api(route, { token: account.session.accessToken }), [matrix[i]]);
    }
  }

  expect('A admin cannot read B catalog item', await api(`/api/v1/lab-test-catalog/${testB}`, { token: adminToken }), [404]);
  expect('B lab role cannot read A catalog item', await api(`/api/v1/lab-test-catalog/${testA}`, { token: accounts.get('lab_b').session.accessToken }), [404]);
  expect('A admin cannot read B order', await api(`/api/v1/lab-orders/${orderB}`, { token: adminToken }), [404]);
  expect('B lab role cannot read A order', await api(`/api/v1/lab-orders/${orderA}`, { token: accounts.get('lab_b').session.accessToken }), [404]);
  expect('A admin cannot read B specimen', await api(`/api/v1/specimens/${specimenB}`, { token: adminToken }), [404]);
  expect('B lab role cannot read A specimen', await api(`/api/v1/specimens/${specimenA}`, { token: accounts.get('lab_b').session.accessToken }), [404]);
  expect('A admin cannot read B result', await api(`/api/v1/lab-results/${resultB}`, { token: adminToken }), [404]);
  expect('B verifier cannot read A result', await api(`/api/v1/lab-results/${resultA}`, { token: accounts.get('verifier_b').session.accessToken }), [404]);
  expect('A admin cannot update B catalog', await api(`/api/v1/lab-test-catalog/${testB}`, { method: 'PATCH', token: adminToken, body: { name: 'forbidden' } }), [404]);
  expect('A admin cannot update B order', await api(`/api/v1/lab-orders/${orderB}`, { method: 'PATCH', token: adminToken, body: { instructions: 'forbidden' } }), [404]);
  expect('A admin cannot update B specimen', await api(`/api/v1/specimens/${specimenB}`, { method: 'PATCH', token: adminToken, body: { bodySite: 'forbidden' } }), [404]);
  expect('A admin cannot update B result', await api(`/api/v1/lab-results/${resultB}`, { method: 'PATCH', token: adminToken, body: { resultText: 'forbidden' } }), [404]);

  const beforeForbiddenCatalog = await db.query('SELECT count(*)::int AS count FROM hms.lab_test_catalog WHERE organization_id=$1 AND code=$2', [orgA, 'PHASE6-DENIED']);
  expect('doctor cannot create catalog test', await api('/api/v1/lab-test-catalog', { method: 'POST', token: accounts.get('doctor_a').session.accessToken, body: { code: 'PHASE6-DENIED', name: 'Denied synthetic test' } }), [403]);
  const afterForbiddenCatalog = await db.query('SELECT count(*)::int AS count FROM hms.lab_test_catalog WHERE organization_id=$1 AND code=$2', [orgA, 'PHASE6-DENIED']);
  check('denied catalog write made no row', beforeForbiddenCatalog.rows[0].count === afterForbiddenCatalog.rows[0].count);

  const serviceRequestId = crypto.randomUUID();
  await db.query(`INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_type,request_number,service_name,requested_by_staff_id,requested_department_id)
    VALUES($1,$2,$3,$4,'laboratory',$5,'Synthetic Phase 6 request','a6100000-0000-4000-8000-000000000001',$6)`, [serviceRequestId, facilityA, patientA, encounterA, `PHASE6-${serviceRequestId.slice(0, 8)}`, departmentA]);
  const createdOrderResponse = await api('/api/v1/lab-orders', { method: 'POST', token: adminToken, body: {
    serviceRequestId, patientId: patientA, encounterId: encounterA, testId: testA, specimenRequired: true,
    instructions: 'Synthetic authenticated tenant/audit test', organizationId: orgB,
    userId: accounts.get('lab_b').appUserId, authUserId: accounts.get('lab_b').authUserId,
    role: 'superadmin', permissions: ['*'],
  } });
  expect('authorized order create ignores spoofed tenant and actor fields', createdOrderResponse, [201]);
  const createdOrder = data(createdOrderResponse, 'authenticated order create');
  const orderAudit = await db.query(`SELECT al.organization_id,al.user_id,lo.status,lo.patient_id
    FROM hms.audit_logs al JOIN hms.lab_orders lo ON lo.id=al.entity_id
    WHERE al.entity_id=$1 AND al.action='lab_order.created'`, [createdOrder.id]);
  check('order tenant and audit actor come from verified auth context', orderAudit.rows.length === 1
    && orderAudit.rows[0].organization_id === orgA && orderAudit.rows[0].user_id === admin.appUserId
    && orderAudit.rows[0].patient_id === patientA && orderAudit.rows[0].status === 'draft');

  const badTestOrder = await api('/api/v1/lab-orders', { method: 'POST', token: adminToken, body: {
    serviceRequestId, patientId: patientA, encounterId: encounterA, testId: testB,
  } });
  expect('order cannot attach a cross-organization catalog test', badTestOrder, [404, 409]);
  const wrongPatientOrder = await api('/api/v1/lab-orders', { method: 'POST', token: adminToken, body: {
    serviceRequestId, patientId: 'a2000000-0000-4000-8000-000000000002', encounterId: encounterA, testId: testA,
  } });
  expect('order cannot mismatch service request patient/encounter', wrongPatientOrder, [404, 422, 409]);
  expect('B technician cannot attach a B test to an A order', await api(`/api/v1/lab-orders/${createdOrder.id}/items`, {
    method: 'POST', token: accounts.get('lab_b').session.accessToken, body: { testIds: [testB] },
  }), [403, 404]);

  const createdCatalog = await api('/api/v1/lab-test-catalog', { method: 'POST', token: adminToken, body: {
    code: `PHASE6-${crypto.randomUUID().slice(0, 8)}`, name: 'Synthetic Phase 6 Catalog', category: 'Security test', specimenType: 'Serum',
    organizationId: orgB, userId: accounts.get('lab_b').appUserId, role: 'superadmin', permissions: ['*'],
  } });
  expect('authorized catalog create ignores spoofed organization and actor', createdCatalog, [201]);
  const catalog = data(createdCatalog, 'catalog create');
  expect('authorized catalog update', await api(`/api/v1/lab-test-catalog/${catalog.id}`, { method: 'PATCH', token: adminToken, body: { name: 'Synthetic Phase 6 Catalog Updated' } }), [200]);
  expect('authorized catalog deactivate', await api(`/api/v1/lab-test-catalog/${catalog.id}`, { method: 'DELETE', token: adminToken }), [200]);
  const catalogAudit = await db.query(`SELECT organization_id,user_id,action FROM hms.audit_logs WHERE entity_id=$1 ORDER BY action`, [catalog.id]);
  check('catalog create/update/deactivate audit is correctly attributed', catalogAudit.rows.length >= 3
    && catalogAudit.rows.every((row) => row.organization_id === orgA && row.user_id === admin.appUserId));

  const createdSpecimenResponse = await api('/api/v1/specimens', { method: 'POST', token: adminToken, body: {
    patientId: patientA, encounterId: encounterA, labOrderId: createdOrder.id, accessionNumber: `PHASE6-${crypto.randomUUID()}`,
    specimenType: 'Serum', status: 'pending', organizationId: orgB, userId: accounts.get('lab_b').appUserId,
  } });
  expect('authorized specimen creation scoped by authenticated organization', createdSpecimenResponse, [201]);
  const createdSpecimen = data(createdSpecimenResponse, 'specimen create');
  expect('specimen cannot pair A patient with B order', await api('/api/v1/specimens', { method: 'POST', token: adminToken, body: {
    patientId: patientA, encounterId: encounterA, labOrderId: orderB, accessionNumber: `PHASE6-X-${crypto.randomUUID()}`,
    specimenType: 'Serum', status: 'pending',
  } }), [404]);

  const itemRow = await db.query('SELECT id FROM hms.lab_order_items WHERE lab_order_id=$1 ORDER BY created_at,id LIMIT 1', [createdOrder.id]);
  assert(itemRow.rows[0]?.id, 'Created order did not produce a lab_order_items row.');
  expect('result rejects performing staff from another organization', await api('/api/v1/lab-results', { method: 'POST', token: adminToken, body: {
    labOrderId: createdOrder.id, labOrderItemId: itemRow.rows[0].id, specimenId: createdSpecimen.id,
    patientId: patientA, encounterId: encounterA, resultText: 'Synthetic preliminary value',
    organizationId: orgB, userId: accounts.get('lab_b').appUserId, performedByStaffId: 'a6100000-0000-4000-8000-000000000004',
  } }), [404]);
  const createdResultResponse = await api('/api/v1/lab-results', { method: 'POST', token: adminToken, body: {
    labOrderId: createdOrder.id, labOrderItemId: itemRow.rows[0].id, specimenId: createdSpecimen.id,
    patientId: patientA, encounterId: encounterA, resultText: 'Synthetic preliminary value', organizationId: orgB,
    userId: accounts.get('lab_b').appUserId,
  } });
  expect('authorized result create validates tenant relationships', createdResultResponse, [201]);
  const createdResult = data(createdResultResponse, 'result create');
  expect('result cannot join an A patient to a B order', await api('/api/v1/lab-results', { method: 'POST', token: adminToken, body: {
    labOrderId: orderB, labOrderItemId: itemRow.rows[0].id, specimenId: specimenB, patientId: patientA, encounterId: encounterA,
  } }), [404, 422]);
  expect('preliminary result action allowed by existing update permission', await api(`/api/v1/lab-results/${createdResult.id}/preliminary`, { method: 'POST', token: adminToken, body: {} }), [200]);
  expect('critical designation allowed by existing update permission', await api(`/api/v1/lab-results/${createdResult.id}/critical`, { method: 'POST', token: adminToken, body: {} }), [200]);

  const actionCases = [
    ['lab order submit is denied without dedicated grant', `/api/v1/lab-orders/${orderA}/submit`, accounts.get('admin_a')],
    ['specimen process is denied without dedicated grant', `/api/v1/specimens/${specimenA}/process`, accounts.get('admin_a')],
    ['specimen reject is denied without dedicated grant', `/api/v1/specimens/${specimenA}/reject`, accounts.get('admin_a')],
    ['result verify is denied without dedicated grant', `/api/v1/lab-results/${createdResult.id}/verify`, accounts.get('admin_a')],
    ['result correction is denied without dedicated grant', `/api/v1/lab-results/${resultB}/correct`, accounts.get('verifier_b')],
    ['critical notification is denied without dedicated grant', `/api/v1/lab-results/${createdResult.id}/critical-notification`, accounts.get('admin_a')],
  ];
  for (const [name, route, account] of actionCases) expect(name, await api(route, { method: 'POST', token: account.session.accessToken, body: { reason: 'Synthetic permission boundary', resultText: 'not authorized', recipientStaffId: 'a6100000-0000-4000-8000-000000000001', method: 'telephone' } }), [403]);

  expect('lab result item creation permission reflects fixture grants', await api('/api/v1/lab-result-items', { method: 'POST', token: adminToken, body: {
    labResultId: createdResult.id, analyteName: 'Synthetic analyte', valueNumeric: 7.1,
  } }), [403]);
  const finalMutation = await api(`/api/v1/lab-results/${resultB}`, { method: 'PATCH', token: accounts.get('verifier_b').session.accessToken, body: { resultText: 'attempted silent final change' } });
  expect('final result mutation guarded by workflow state', finalMutation, [409, 403]);

  const refresh = await api('/api/v1/auth/refresh', { method: 'POST', body: { refreshToken: admin.session.refreshToken } });
  expect('refresh token rotation', refresh, [200]);
  const refreshedSession = data(refresh, 'refresh');
  expect('refreshed JWT context remains valid', await api('/api/v1/auth/context', { token: refreshedSession.accessToken }), [200]);
  const logout = await api('/api/v1/auth/logout', { method: 'POST', token: refreshedSession.accessToken });
  expect('logout revokes Supabase session', logout, [200]);
  const refreshReplay = await api('/api/v1/auth/refresh', { method: 'POST', body: { refreshToken: refreshedSession.refreshToken } });
  expect('logged-out refresh token rejected', refreshReplay, [400, 401]);

  const workflowAfter = await workflowGrantState();
  const allGrantsAfter = await fullLaboratoryGrantState();
  check('workflow permission grants unchanged', JSON.stringify(workflowBefore) === JSON.stringify(workflowAfter)
    && workflowAfter.every((row) => row.grants === 0));
  check('no laboratory role-permission rows were added or removed', JSON.stringify(allGrantsBefore) === JSON.stringify(allGrantsAfter));
  report.roleGrantSnapshot.workflowRoleGrantCountAfter = workflowAfter.reduce((sum, row) => sum + row.grants, 0);
  report.roleGrantSnapshot.fullLaboratoryGrantRowsAfter = allGrantsAfter.length;

  report.syntheticTestIdentitiesCreated = accounts.size;
  report.syntheticAppUserRoleMappingsUpdated = roleAccounts.length;
  report.roleCoverageNote = 'The fixture has no Organization A lab technician or verifier assignment; lab_technician, lab_verifier, and unauthorized role checks ran in Organization B.';
  report.productionAccessed = false;
  report.applicationCheckStatus = report.checks.every((entry) => entry.passed) ? 'PASS' : 'FAIL';
  report.securityFindings = report.databaseSecurity.rlsEnabledTableCount === 0 || report.databaseSecurity.policyCount === 0
    ? [{ severity: 'high', area: 'PostgreSQL RLS', message: 'No hms table has row-level security enabled and there are no hms policies; the HTTP checks establish application-layer JWT/RBAC and tenant filtering only.' }]
    : [];
  report.status = report.applicationCheckStatus !== 'PASS' ? 'FAIL' : report.securityFindings.length ? 'PARTIAL' : 'PASS';
  await new Promise((resolve) => server.close(resolve));
  activeServer = null;
  await nextApp.close();
  activeNextApp = null;
  await db.end();
  activeDatabase = null;

  const reportDir = path.join(process.cwd(), 'tests', 'reports');
  fs.mkdirSync(reportDir, { recursive: true });
  const jsonPath = path.join(reportDir, 'phase6-authenticated-security-result.json');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const summary = [
    '# Phase 6 Authenticated Security Verification', '',
    `- Result: **${report.status}**`,
    `- Generated: ${report.generatedAt}`,
    `- Supabase project: \`${projectRef}\` (disposable)`,
    `- Database: \`${report.databaseIdentity.database}\` as \`${report.databaseIdentity.role}\` via the disposable pooler`,
    `- PostgreSQL RLS: **${report.databaseSecurity.rlsEnabledTableCount}/${report.databaseSecurity.hmsTableCount} tables enabled; ${report.databaseSecurity.policyCount} policies**`,
    `- Application checks: **${report.applicationCheckStatus}**`,
    `- Production accessed: **no**`,
    `- Synthetic Auth identities created: ${report.syntheticTestIdentitiesCreated}`,
    `- Fixture role mappings updated: ${report.syntheticAppUserRoleMappingsUpdated}`,
    `- Dedicated workflow permission grants before/after: ${report.roleGrantSnapshot.workflowRoleGrantCountBefore}/${report.roleGrantSnapshot.workflowRoleGrantCountAfter}`,
    `- Role coverage: ${report.roleCoverageNote}`,
    '', '## Security finding', '',
    ...report.securityFindings.map((finding) => `- **${finding.severity.toUpperCase()} — ${finding.area}:** ${finding.message}`),
    '', '## Checks', '',
    ...report.checks.map((entry) => `- ${entry.passed ? 'PASS' : 'FAIL'} — ${entry.name}${entry.detail ? ` (${JSON.stringify(entry.detail)})` : ''}`),
    '', 'Synthetic Auth users and synthetic HTTP test data remain in the disposable project. Passwords, access tokens, refresh tokens, and anon keys are not included in this report.', '',
  ].join('\n');
  fs.writeFileSync(path.join(reportDir, 'phase6-authenticated-security-result.md'), summary, 'utf8');
  console.log(JSON.stringify({ status: report.status, checkCount: report.checks.length, passed: report.checks.filter((entry) => entry.passed).length, failed: report.checks.filter((entry) => !entry.passed).map((entry) => entry.name), report: path.relative(process.cwd(), jsonPath) }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(report.status === 'PASS' ? 0 : report.status === 'PARTIAL' ? 2 : 1);
}

main().catch((error) => {
  console.error(JSON.stringify(safeError(error)));
  Promise.resolve().then(async () => {
    if (activeServer?.listening) {
      activeServer.closeAllConnections?.();
      await Promise.race([
        new Promise((resolve) => activeServer.close(resolve)),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
    if (activeNextApp) await activeNextApp.close().catch(() => {});
    if (activeDatabase) await activeDatabase.end().catch(() => {});
    process.exit(1);
  });
});
