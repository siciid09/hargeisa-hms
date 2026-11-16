/* eslint-disable @typescript-eslint/no-require-imports */
// Authenticated Laboratory RBAC mapping test. All writes are guarded to the
// disposable Supabase project and use a CA-verified PostgreSQL connection.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { Client } = require('pg');

const projectRef = 'kncrcyvzyqyzgcsdaoeh';
const orgA = 'a0000000-0000-4000-8000-000000000001';
const orgB = 'a0000000-0000-4000-8000-000000000002';
const patientA = 'a2000000-0000-4000-8000-000000000001';
const patientB = 'a2000000-0000-4000-8000-000000000002';
const encounterA = 'a3000000-0000-4000-8000-000000000001';
const encounterB = 'a3000000-0000-4000-8000-000000000002';
const testA = 'ab000000-0000-4000-8000-000000000004';
const testB = 'ab000000-0000-4000-8000-000000000001';
const seniorDoctorRoleId = 'a7100000-0000-4000-8000-000000000007';
const unauthorizedRoleId = 'a7100000-0000-4000-8000-000000000006';
const workflowCodes = [
  'lab_orders.submit', 'specimens.process', 'specimens.reject',
  'lab_results.verify', 'lab_results.correct', 'lab_results.critical_notify',
];
const roleDefinitions = [
  {
    permission: 'lab_orders.submit',
    proposedRole: 'Senior Doctor (organization-scoped; fixture code senior_doctor)',
    roleCode: 'senior_doctor',
    organization: 'A',
    reason: 'The Senior Doctor owns clinical authorization to submit a drafted Laboratory order. Keep order submission separate from administrative CRUD and laboratory processing.',
    excludedRoles: ['Administrator', 'Doctor', 'Nurse', 'Laboratory Technician', 'Laboratory Verifier', 'Unauthorized user'],
    authorizedActor: 'Senior Doctor',
    unauthorizedActor: 'Doctor',
  },
  {
    permission: 'specimens.process',
    proposedRole: 'Laboratory Technician (organization-scoped)',
    roleCode: 'lab_technician',
    organization: 'B',
    reason: 'Processing a received specimen is a Laboratory bench operation assigned to Laboratory staff.',
    excludedRoles: ['Administrator', 'Senior Doctor', 'Doctor', 'Nurse', 'Laboratory Verifier', 'Unauthorized user'],
    authorizedActor: 'Laboratory Technician',
    unauthorizedActor: 'Laboratory Verifier',
  },
  {
    permission: 'specimens.reject',
    proposedRole: 'Laboratory Technician (organization-scoped)',
    roleCode: 'lab_technician',
    organization: 'B',
    reason: 'Rejecting a specimen with a recorded reason is a Laboratory handling operation.',
    excludedRoles: ['Administrator', 'Senior Doctor', 'Doctor', 'Nurse', 'Laboratory Verifier', 'Unauthorized user'],
    authorizedActor: 'Laboratory Technician',
    unauthorizedActor: 'Laboratory Verifier',
  },
  {
    permission: 'lab_results.verify',
    proposedRole: 'Laboratory Verifier (organization-scoped)',
    roleCode: 'lab_verifier',
    organization: 'B',
    reason: 'Final verification is a separate review step assigned to the Laboratory Verifier.',
    excludedRoles: ['Administrator', 'Senior Doctor', 'Doctor', 'Nurse', 'Laboratory Technician', 'Unauthorized user'],
    authorizedActor: 'Laboratory Verifier',
    unauthorizedActor: 'Laboratory Technician',
  },
  {
    permission: 'lab_results.correct',
    proposedRole: 'Laboratory Verifier (organization-scoped)',
    roleCode: 'lab_verifier',
    organization: 'B',
    reason: 'Correction of a finalized result is a sensitive, audited action for the Laboratory Verifier.',
    excludedRoles: ['Administrator', 'Senior Doctor', 'Doctor', 'Nurse', 'Laboratory Technician', 'Unauthorized user'],
    authorizedActor: 'Laboratory Verifier',
    unauthorizedActor: 'Laboratory Technician',
  },
  {
    permission: 'lab_results.critical_notify',
    proposedRole: 'Laboratory Verifier (organization-scoped)',
    roleCode: 'lab_verifier',
    organization: 'B',
    reason: 'The Laboratory Verifier records the required recipient, method, and time for a critical result notification.',
    excludedRoles: ['Administrator', 'Senior Doctor', 'Doctor', 'Nurse', 'Laboratory Technician', 'Unauthorized user'],
    authorizedActor: 'Laboratory Verifier',
    unauthorizedActor: 'Laboratory Technician',
  },
];

let activeDatabase = null;
let activeNextApp = null;
let activeServer = null;
let temporaryReadOnlyGranted = false;
const report = {
  generatedAt: new Date().toISOString(),
  projectRef,
  environment: 'disposable Supabase project only',
  productionAccessed: false,
  classification: 'C',
  status: 'Unable to validate',
  identity: null,
  partialStateNormalization: null,
  mappingEvidence: [
    'database/migrations/20260925_pharmacy_inventory.sql states Hargeisa has Administrator and Senior Doctor roles; it describes no pharmacy/store role.',
    'src/components/modules/laboratory/laboratory-orders.tsx exposes Submit order only for lab_orders.submit on a draft order.',
    'src/components/modules/laboratory/laboratory-specimens.tsx gates process and reject actions on specimens.process and specimens.reject.',
    'src/components/modules/laboratory/laboratory-results.tsx gates final verification, corrections, and critical-result notification on their corresponding dedicated permissions.',
    'src/modules/laboratory-workflow/workflow.controller.ts binds each HTTP mutation to the dedicated permission; auth.organizationId and auth.userId are passed into workflow services.',
    'src/modules/laboratory-workflow/workflow.service.ts scopes entity lookup by patient organization and writes audit events using authenticated identity.',
    'Permission grants attach to organization-owned hms.roles IDs, so each proposed assignment is organization-scoped.',
  ],
  roleCatalog: [],
  rolePermissionSnapshotBefore: [],
  rolePermissionSnapshotAfter: [],
  mappingRowsBefore: null,
  mappingRowsAfter: null,
  rolePermissionDelta: null,
  regressionSuites: {
    typescript: 'NOT TESTED',
    lint: 'NOT TESTED',
    build: 'NOT TESTED',
    laboratory: 'NOT TESTED',
    inventory: 'NOT TESTED',
    authenticatedSecurityBaseline: 'NOT TESTED',
    laboratoryApplicationIntegration: 'PASS - completed before the role mapping run',
  },
  temporaryReadOnlyFixture: null,
  checks: [],
  roleMappings: roleDefinitions.map((item) => ({
    permission: item.permission,
    proposedRole: item.proposedRole,
    roleCode: item.roleCode,
    organizationScope: item.organization,
    reason: item.reason,
    rolesExcluded: item.excludedRoles,
    authorizedTest: 'Not run',
    unauthorizedTest: 'Not run',
    result: 'NOT RUN',
  })),
  fixtureNotes: [
    'The repository describes a Hargeisa Senior Doctor role, while the existing disposable replica did not contain one. A synthetic senior_doctor representation was added to the disposable fixture only; the production role code was not inspected.',
    'Permission catalog entries remain global. Assignments are organization-scoped through each hms.roles row and hms.role_permissions.role_id.',
  ],
};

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

function safeError(error) {
  const message = String(error?.message ?? error)
    .replace(/(?:postgres(?:ql)?:\/\/)[^\s"']+/gi, '[redacted connection string]')
    .replace(/(?:Bearer\s+)[^\s"']+/gi, 'Bearer [redacted]');
  return { name: error?.name ?? 'Error', code: error?.code ?? null, message: message.slice(0, 300) };
}

function saveReport() {
  const reportDir = path.join(process.cwd(), 'tests', 'reports');
  fs.mkdirSync(reportDir, { recursive: true });
  const jsonPath = path.join(reportDir, 'laboratory-rbac-role-mapping-result.json');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const markdown = [
    '# Laboratory RBAC Role Mapping Test', '',
    `- Result: **${report.classification} - ${report.status}**`,
    `- Generated: ${report.generatedAt}`,
    `- Environment: disposable project ${projectRef}`,
    `- Database identity: **${report.identity ? `${report.identity.database} as ${report.identity.currentUser}, ${report.identity.postgresVersion}` : 'not verified'}**; transaction_read_only: **${report.identity?.transactionReadOnly ?? 'not verified'}**`,
    `- Verified TLS: **${report.identity?.tlsVerified ? 'yes' : 'not established'}**`,
    `- Production accessed or modified: **no**`,
    `- New workflow grants before/after: **${report.mappingRowsBefore ?? 'not read'}/${report.mappingRowsAfter ?? 'not read'}**`,
    `- Existing role permission delta: **${report.rolePermissionDelta?.matchesExpected ? 'exactly six proposed grants' : 'not verified'}**`,
    '',
    '| Permission | Proposed Role | Reason | Authorized Test | Unauthorized Test | Result |',
    '|---|---|---|---|---|---|',
    ...report.roleMappings.map((row) => `| \`${row.permission}\` | ${row.proposedRole} | ${row.reason} Exclude: ${row.rolesExcluded.join(', ')}. | ${row.authorizedTest} | ${row.unauthorizedTest} | ${row.result} |`),
    '',
    '## Scope and checks', '',
    ...report.checks.map((item) => `- ${item.passed ? 'PASS' : 'FAIL'} - ${item.name}${item.detail ? ` (${JSON.stringify(item.detail)})` : ''}`),
    '',
    '## Existing role definitions', '',
    '| Organization | Role code | Role name |', '|---|---|---|',
    ...report.roleCatalog.map((role) => `| ${role.organization_id} | ${role.code} | ${role.name} |`),
    '',
    '## Mapping evidence', '',
    ...report.mappingEvidence.map((item) => `- ${item}`),
    '',
    '## Permission snapshots', '',
    `- Before: ${report.rolePermissionSnapshotBefore.length} role-permission assignments.`,
    ...report.rolePermissionSnapshotBefore.map((row) => `  - ${row.organization_id} | ${row.role_code} | ${row.permission_code}`),
    `- After: ${report.rolePermissionSnapshotAfter.length} role-permission assignments.`,
    ...report.rolePermissionSnapshotAfter.map((row) => `  - ${row.organization_id} | ${row.role_code} | ${row.permission_code}`),
    '',
    '## Exact permission diff', '',
    ...(report.rolePermissionDelta ? [
      `- Added: ${report.rolePermissionDelta.added.length}`,
      ...report.rolePermissionDelta.added.map((key) => `  - ${key}`),
      `- Removed: ${report.rolePermissionDelta.removed.length}`,
      ...report.rolePermissionDelta.removed.map((key) => `  - ${key}`),
      `- Matches the six intended organization-scoped assignments: **${report.rolePermissionDelta.matchesExpected ? 'PASS' : 'FAIL'}**`,
    ] : ['- NOT TESTED']),
    '',
    '## Regression suites', '',
    ...Object.entries(report.regressionSuites).map(([name, result]) => `- ${name}: **${result}**`),
    '',
    ...(report.partialStateNormalization ? [
      '## Partial-state normalization', '',
      `- Status: **${report.partialStateNormalization.status}**`,
      `- Before: ${report.partialStateNormalization.before?.totalRolePermissionRows ?? 'unknown'} total grants; ${report.partialStateNormalization.before?.workflowGrantRows ?? 'unknown'} of the six workflow grants.`,
      `- Removed only: ${(report.partialStateNormalization.removed ?? []).join(', ') || 'none'}`,
      `- Restored baseline: ${report.partialStateNormalization.after?.totalRolePermissionRows ?? 'unknown'} total grants; ${report.partialStateNormalization.after?.workflowGrantRows ?? 'unknown'} of the six workflow grants.`,
      '',
    ] : []),
    '## Fixture notes', '',
    ...report.fixtureNotes.map((item) => `- ${item}`),
    '',
    'Synthetic Auth identities and synthetic workflow rows are confined to the disposable project. Passwords, access tokens, refresh tokens, anon keys, patient details, and database connection strings are not included.',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(reportDir, 'laboratory-rbac-role-mapping-result.md'), markdown, 'utf8');
}

async function main() {
  const check = (name, passed, detail = undefined) => {
    report.checks.push({ name, passed: Boolean(passed), ...(detail ? { detail } : {}) });
    if (!passed) console.error(`FAIL ${name}${detail ? `: ${JSON.stringify(detail)}` : ''}`);
  };
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const env = readEnvFile();
  const supabaseUrl = env.get('SUPABASE_URL') || env.get('NEXT_PUBLIC_SUPABASE_URL');
  const anonKey = env.get('SUPABASE_ANON_KEY') || env.get('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const rawDatabaseUrl = env.get('DATABASE_URL');
  const rawProductionUrl = env.get('PRODUCTION_DATABASE_URL');
  const caSetting = env.get('PRODUCTION_DB_CA_FILE');
  assert(supabaseUrl && anonKey && rawDatabaseUrl && rawProductionUrl && caSetting, 'Disposable Supabase, both database routes, or CA setting is absent.');
  const caPath = path.resolve(process.cwd(), caSetting);
  const ca = fs.readFileSync(caPath, 'utf8');
  assert(ca.includes('-----BEGIN CERTIFICATE-----'), 'Configured PostgreSQL CA is not a readable PEM certificate.');
  const expectedSupabaseUrl = `https://${projectRef}.supabase.co`;
  assert(new URL(supabaseUrl).origin === expectedSupabaseUrl, 'Supabase Auth URL is not the authorized disposable project.');
  for (const key of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']) {
    const configured = env.get(key);
    if (configured) assert(new URL(configured).origin === expectedSupabaseUrl, `${key} does not match the disposable project.`);
  }
  const databaseUrl = new URL(rawDatabaseUrl);
  const productionUrl = new URL(rawProductionUrl);
  assert(databaseUrl.hostname === 'aws-1-eu-west-1.pooler.supabase.com', 'DATABASE_URL host is not the authorized disposable pooler.');
  assert(decodeURIComponent(databaseUrl.username) === `postgres.${projectRef}` && databaseUrl.pathname === '/postgres', 'DATABASE_URL project or database does not match the disposable project.');
  assert(productionUrl.hostname !== databaseUrl.hostname || decodeURIComponent(productionUrl.username) !== decodeURIComponent(databaseUrl.username), 'Production and disposable routes are not distinct.');
  const anonClaims = JSON.parse(Buffer.from(anonKey.split('.')[1], 'base64url').toString('utf8'));
  assert(anonClaims.ref === projectRef && anonClaims.role === 'anon', 'Supabase anon key is not for the disposable project.');

  const directUrl = new URL(databaseUrl.href);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directUrl.searchParams.delete(key);
  const appUrl = new URL(directUrl.href);
  appUrl.searchParams.set('sslmode', 'verify-full');
  appUrl.searchParams.set('sslrootcert', caPath);
  process.env.NODE_ENV = 'production';
  process.env.SUPABASE_URL = expectedSupabaseUrl;
  process.env.NEXT_PUBLIC_SUPABASE_URL = expectedSupabaseUrl;
  process.env.SUPABASE_ANON_KEY = anonKey;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anonKey;
  process.env.DATABASE_URL = appUrl.href;

  const db = new Client({
    connectionString: directUrl.href,
    ssl: { ca, rejectUnauthorized: true, servername: databaseUrl.hostname },
    connectionTimeoutMillis: 15000,
  });
  activeDatabase = db;
  await db.connect();
  await db.query('BEGIN TRANSACTION READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database,current_user AS current_user,version() AS version,current_setting('transaction_read_only') AS transaction_read_only")).rows[0];
  assert(identity.database === 'postgres' && identity.current_user === 'postgres' && identity.transaction_read_only === 'on', 'Disposable PostgreSQL identity or read-only check failed.');
  report.identity = {
    projectRef,
    database: identity.database,
    currentUser: identity.current_user,
    postgresVersion: identity.version.split(',')[0],
    transactionReadOnly: identity.transaction_read_only,
    tlsVerified: true,
  };
  check('Disposable project identity and verified read-only transaction', true);
  await db.query('ROLLBACK');

  const snapshotRolePermissions = async () => (await db.query(`SELECT r.organization_id,r.code AS role_code,p.code AS permission_code
    FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id
    JOIN hms.permissions p ON p.id=rp.permission_id
    ORDER BY r.organization_id,r.code,p.code`)).rows;
  const normalizedGrantKeys = (rows) => rows.map((row) => `${row.organization_id}|${row.role_code}|${row.permission_code}`).sort();
  const beforeAllGrants = await snapshotRolePermissions();
  const normalizationPath = path.join(process.cwd(), 'tests', 'reports', 'laboratory-rbac-normalization.snapshot.json');
  if (fs.existsSync(normalizationPath)) report.partialStateNormalization = JSON.parse(fs.readFileSync(normalizationPath, 'utf8'));
  report.roleCatalog = (await db.query('SELECT organization_id,code,name FROM hms.roles ORDER BY organization_id,code')).rows;
  report.rolePermissionSnapshotBefore = beforeAllGrants;
  const beforeWorkflowGrants = await db.query('SELECT count(*)::int AS count FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.code=ANY($1::text[])', [workflowCodes]);
  assert(beforeWorkflowGrants.rows[0].count === 0, 'Expected the six workflow permissions to have zero role assignments before this disposable test.');
  report.mappingRowsBefore = beforeWorkflowGrants.rows[0].count;

  const seniorRoleFixture = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'laboratory-senior-doctor-role.sql'), 'utf8');
  await db.query(seniorRoleFixture);
  const seniorFixtureCheck = await db.query(`SELECT r.id AS role_id,u.id AS user_id,s.id AS staff_id
    FROM hms.roles r JOIN hms.user_roles ur ON ur.role_id=r.id
    JOIN hms.app_users u ON u.id=ur.user_id JOIN hms.staff s ON s.user_id=u.id
    WHERE r.organization_id=$1 AND r.code='senior_doctor' AND u.username='synthetic_senior_doctor_a'
      AND s.organization_id=$1`, [orgA]);
  assert(seniorFixtureCheck.rowCount === 1 && seniorFixtureCheck.rows[0].role_id === seniorDoctorRoleId, 'Disposable Senior Doctor role fixture did not resolve as expected.');

  const settingsResponse = await fetch(`${expectedSupabaseUrl}/auth/v1/settings`, { headers: { apikey: anonKey } });
  assert(settingsResponse.ok, 'Could not read disposable Auth settings.');
  const settings = await settingsResponse.json();
  assert(settings.mailer_autoconfirm === true, 'Disposable Auth email autoconfirm is not enabled.');

  const nextModule = createRequire(path.join(process.cwd(), 'package.json'))('next');
  const nextApp = nextModule({ dev: false, dir: process.cwd(), quiet: true });
  activeNextApp = nextApp;
  await nextApp.prepare();
  const server = http.createServer(nextApp.getRequestHandler());
  activeServer = server;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const api = async (route, { method = 'GET', token, body } = {}) => {
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${baseUrl}${route}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    let payload = null;
    try { payload = await response.json(); } catch {}
    return { status: response.status, payload };
  };
  const mappingCheck = (name, passed, detail = undefined) => check(name, passed, detail);
  const expectStatus = (name, response, status) => mappingCheck(name, response.status === status, { status: response.status, expected: status, code: response.payload?.error?.code ?? null });
  const data = (response, name) => {
    assert(response.payload?.success && response.payload.data, `${name} did not return a successful data payload.`);
    return response.payload.data;
  };

  const accountDefinitions = [
    { label: 'administrator', username: 'synthetic_admin_a', organizationId: orgA, roleCode: 'admin' },
    { label: 'seniorDoctor', username: 'synthetic_senior_doctor_a', organizationId: orgA, roleCode: 'senior_doctor' },
    { label: 'doctor', username: 'synthetic_doctor_a', organizationId: orgA, roleCode: 'doctor' },
    { label: 'laboratoryTechnician', username: 'synthetic_lab_b', organizationId: orgB, roleCode: 'lab_technician' },
    { label: 'laboratoryVerifier', username: 'synthetic_verifier_b', organizationId: orgB, roleCode: 'lab_verifier' },
    { label: 'readOnly', username: 'synthetic_unauthorized_b', organizationId: orgB, roleCode: 'unauthorized' },
  ];
  const accounts = new Map();
  const signup = async (label) => {
    const email = `labrbac-${label}-${crypto.randomUUID()}@example.invalid`;
    const password = crypto.randomBytes(36).toString('base64url');
    const response = await fetch(`${expectedSupabaseUrl}/auth/v1/signup`, {
      method: 'POST', headers: { apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, data: { full_name: `Synthetic ${label}`, organizationId: orgB, role: 'superadmin', permissions: ['*'] } }),
    });
    let result = null;
    try { result = await response.json(); } catch {}
    assert(response.ok && result?.user?.id, 'Synthetic disposable Auth signup failed; credential data was suppressed.');
    assert(result.user.email_confirmed_at || result.user.confirmed_at, 'Synthetic Auth identity was not auto-confirmed.');
    accounts.set(label, { email, password, authUserId: result.user.id });
  };
  for (const account of accountDefinitions) await signup(account.label);
  await signup('noOrganization');

  await db.query('BEGIN');
  try {
    for (const definition of accountDefinitions) {
      const account = accounts.get(definition.label);
      const updated = await db.query(`UPDATE hms.app_users SET auth_user_id=$2,email=$3,updated_at=now()
        WHERE username=$1 RETURNING id`, [definition.username, account.authUserId, account.email]);
      assert(updated.rowCount === 1, `Expected one synthetic app_user for role ${definition.roleCode}.`);
      account.appUserId = updated.rows[0].id;
      account.organizationId = definition.organizationId;
      account.roleCode = definition.roleCode;
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }

  for (const definition of accountDefinitions) {
    const account = accounts.get(definition.label);
    const login = await api('/api/v1/auth/login', { method: 'POST', body: { identifier: account.email, password: account.password } });
    expectStatus(`Login ${definition.roleCode}`, login, 200);
    const session = data(login, `Login ${definition.roleCode}`);
    assert(session.userId === account.authUserId && session.accessToken && session.refreshToken, 'Authenticated session subject did not match its synthetic Auth user.');
    const claims = JSON.parse(Buffer.from(session.accessToken.split('.')[1], 'base64url').toString('utf8'));
    assert(claims.sub === account.authUserId && claims.iss === `${expectedSupabaseUrl}/auth/v1` && claims.aud === 'authenticated', 'JWT subject, issuer, or audience was unexpected.');
    assert(claims.user_metadata?.role === 'superadmin' && claims.user_metadata?.organizationId === orgB, 'Hostile JWT metadata was not present for the spoof-resistance test.');
    account.session = session;
    const context = await api('/api/v1/auth/context', { token: session.accessToken });
    expectStatus(`Database role context ${definition.roleCode}`, context, 200);
    const resolved = data(context, `Role context ${definition.roleCode}`);
    assert(resolved.organizationId === definition.organizationId && resolved.role.code === definition.roleCode, 'Database membership did not override untrusted Auth metadata.');
  }
  const noOrgAccount = accounts.get('noOrganization');
  const noOrgLogin = await api('/api/v1/auth/login', { method: 'POST', body: { identifier: noOrgAccount.email, password: noOrgAccount.password } });
  expectStatus('Login user without organization membership', noOrgLogin, 200);
  noOrgAccount.session = data(noOrgLogin, 'No-organization login');
  expectStatus('No-organization account has no HMS context', await api('/api/v1/auth/context', { token: noOrgAccount.session.accessToken }), 401);

  const mappingSql = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'laboratory-rbac-role-mapping.sql'), 'utf8');
  await db.query(mappingSql);
  const afterMappingRows = await db.query(`SELECT p.code,r.organization_id,r.code AS role_code,count(rp.role_id)::int AS grants
    FROM hms.permissions p LEFT JOIN hms.role_permissions rp ON rp.permission_id=p.id
    LEFT JOIN hms.roles r ON r.id=rp.role_id WHERE p.code=ANY($1::text[])
    GROUP BY p.code,r.organization_id,r.code ORDER BY p.code,r.organization_id,r.code`, [workflowCodes]);
  const expectedKeys = [
    `${orgA}|senior_doctor|lab_orders.submit`,
    `${orgB}|lab_technician|specimens.process`,
    `${orgB}|lab_technician|specimens.reject`,
    `${orgB}|lab_verifier|lab_results.verify`,
    `${orgB}|lab_verifier|lab_results.correct`,
    `${orgB}|lab_verifier|lab_results.critical_notify`,
  ].sort();
  const observedKeys = afterMappingRows.rows.filter((row) => row.role_code).map((row) => `${row.organization_id}|${row.role_code}|${row.code}`).sort();
  report.mappingRowsAfter = observedKeys.length;
  mappingCheck('Only the proposed organization-scoped role mappings were inserted', JSON.stringify(observedKeys) === JSON.stringify(expectedKeys));
  mappingCheck('Each workflow permission has one assignment and six total', observedKeys.length === 6 && afterMappingRows.rows.length === 6 && afterMappingRows.rows.every((row) => row.grants === 1));
  mappingCheck('Administrator received none of the six workflow permissions', !observedKeys.some((key) => key.includes('|admin|')));

  const readOnlyGrant = await db.query(`INSERT INTO hms.role_permissions(role_id,permission_id)
    SELECT r.id,p.id FROM hms.roles r JOIN hms.permissions p ON p.code='lab_results.read'
    WHERE r.id=$1 ON CONFLICT (role_id,permission_id) DO NOTHING RETURNING role_id`, [unauthorizedRoleId]);
  assert(readOnlyGrant.rowCount === 1, 'Could not add the temporary read-only Laboratory fixture grant.');
  temporaryReadOnlyGranted = true;
  report.temporaryReadOnlyFixture = { permission: 'lab_results.read', role: 'test-only unauthorized fixture role', removedAfterTests: false };

  const insertOrder = async (organizationId, patientId, encounterId, testId) => {
    const test = await db.query(`SELECT code,name,specimen_type,unit,reference_range_text FROM hms.lab_test_catalog
      WHERE id=$1 AND organization_id=$2 AND active=true`, [testId, organizationId]);
    assert(test.rowCount === 1, 'A synthetic Laboratory catalog test was not available in the intended organization.');
    const orderId = crypto.randomUUID();
    await db.query(`INSERT INTO hms.lab_orders(id,patient_id,encounter_id,test_id,status,specimen_required,instructions)
      VALUES($1,$2,$3,$4,'draft',true,'Synthetic disposable RBAC workflow test')`, [orderId, patientId, encounterId, testId]);
    const item = test.rows[0];
    const orderItem = await db.query(`INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,
      specimen_type_snapshot,reference_range_snapshot,unit_snapshot,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,'draft') RETURNING id`, [orderId, testId, item.code, item.name, item.specimen_type, item.reference_range_text, item.unit]);
    return { id: orderId, itemId: orderItem.rows[0].id };
  };
  const insertSpecimen = async (organizationId, patientId, encounterId, orderId, status = 'received') => {
    const specimenId = crypto.randomUUID();
    await db.query(`INSERT INTO hms.specimens(id,patient_id,encounter_id,lab_order_id,accession_number,specimen_type,status)
      VALUES($1,$2,$3,$4,$5,'Synthetic Serum',$6)`, [specimenId, patientId, encounterId, orderId, `RBAC-${crypto.randomUUID()}`, status]);
    return specimenId;
  };
  const insertResult = async (organizationId, patientId, encounterId, orderId, orderItemId, specimenId, resultStatus, critical = false) => {
    const resultId = crypto.randomUUID();
    await db.query(`INSERT INTO hms.lab_results(id,lab_order_id,lab_order_item_id,specimen_id,patient_id,encounter_id,
      result_status,result_text,performed_by_staff_id,resulted_at,critical_result)
      VALUES($1,$2,$3,$4,$5,$6,$7,'Synthetic disposable RBAC result','a6100000-0000-4000-8000-000000000004',now(),$8)`,
    [resultId, orderId, orderItemId, specimenId, patientId, encounterId, resultStatus, critical]);
    return resultId;
  };

  const processOrder = await insertOrder(orgB, patientB, encounterB, testB);
  const processSpecimen = await insertSpecimen(orgB, patientB, encounterB, processOrder.id);
  const rejectOrder = await insertOrder(orgB, patientB, encounterB, testB);
  const rejectSpecimen = await insertSpecimen(orgB, patientB, encounterB, rejectOrder.id);
  const verifyOrder = await insertOrder(orgB, patientB, encounterB, testB);
  const verifySpecimen = await insertSpecimen(orgB, patientB, encounterB, verifyOrder.id);
  const verifyResult = await insertResult(orgB, patientB, encounterB, verifyOrder.id, verifyOrder.itemId, verifySpecimen, 'preliminary');
  const correctOrder = await insertOrder(orgB, patientB, encounterB, testB);
  const correctSpecimen = await insertSpecimen(orgB, patientB, encounterB, correctOrder.id);
  const correctResult = await insertResult(orgB, patientB, encounterB, correctOrder.id, correctOrder.itemId, correctSpecimen, 'final');
  const notifyOrder = await insertOrder(orgB, patientB, encounterB, testB);
  const notifySpecimen = await insertSpecimen(orgB, patientB, encounterB, notifyOrder.id);
  const notifyResult = await insertResult(orgB, patientB, encounterB, notifyOrder.id, notifyOrder.itemId, notifySpecimen, 'preliminary', true);
  const submitOrder = await insertOrder(orgA, patientA, encounterA, testA);

  const labTech = accounts.get('laboratoryTechnician');
  const verifier = accounts.get('laboratoryVerifier');
  const admin = accounts.get('administrator');
  const seniorDoctor = accounts.get('seniorDoctor');
  const doctor = accounts.get('doctor');
  const readOnly = accounts.get('readOnly');
  const cases = [
    { code: 'lab_orders.submit', route: `/api/v1/lab-orders/${submitOrder.id}/submit`, actor: seniorDoctor, body: { organizationId: orgB, userId: labTech.appUserId, authUserId: labTech.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: doctor, entityId: submitOrder.id, auditAction: 'lab_order.submitted', organizationId: orgA },
    { code: 'specimens.process', route: `/api/v1/specimens/${processSpecimen}/process`, actor: labTech, body: { organizationId: orgA, userId: admin.appUserId, authUserId: admin.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: verifier, entityId: processSpecimen, auditAction: 'specimen.processing', organizationId: orgB },
    { code: 'specimens.reject', route: `/api/v1/specimens/${rejectSpecimen}/reject`, actor: labTech, body: { reason: 'Synthetic rejection reason', organizationId: orgA, userId: admin.appUserId, authUserId: admin.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: verifier, entityId: rejectSpecimen, auditAction: 'specimen.rejected', organizationId: orgB },
    { code: 'lab_results.verify', route: `/api/v1/lab-results/${verifyResult}/verify`, actor: verifier, body: { organizationId: orgA, userId: admin.appUserId, authUserId: admin.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: labTech, entityId: verifyResult, auditAction: 'lab_result.final', organizationId: orgB },
    { code: 'lab_results.correct', route: `/api/v1/lab-results/${correctResult}/correct`, actor: verifier, body: { reason: 'Synthetic audited correction', resultText: 'Corrected synthetic result', organizationId: orgA, userId: admin.appUserId, authUserId: admin.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: labTech, entityId: correctResult, auditAction: 'lab_result.corrected', organizationId: orgB },
    { code: 'lab_results.critical_notify', route: `/api/v1/lab-results/${notifyResult}/critical-notification`, actor: verifier, body: { recipientStaffId: 'a6100000-0000-4000-8000-000000000004', method: 'telephone', notes: 'Synthetic test notification', organizationId: orgA, userId: admin.appUserId, authUserId: admin.authUserId, role: 'superadmin', permissions: ['*'] }, unauthorized: labTech, entityId: notifyResult, auditAction: 'lab_result.critical_notified', organizationId: orgB },
  ];

  for (const item of cases) {
    const mapping = report.roleMappings.find((row) => row.permission === item.code);
    const authorizedResponse = await api(item.route, { method: 'POST', token: item.actor.session.accessToken, body: item.body });
    expectStatus(`${item.code}: proposed role authorized`, authorizedResponse, 200);
    mapping.authorizedTest = `${item.actor.roleCode}: HTTP ${authorizedResponse.status}`;
    const deniedResponse = await api(item.route, { method: 'POST', token: item.unauthorized.session.accessToken, body: item.body });
    expectStatus(`${item.code}: unauthorized role receives 403`, deniedResponse, 403);
    mapping.unauthorizedTest = `${item.unauthorized.roleCode}: HTTP ${deniedResponse.status}`;
    mapping.result = authorizedResponse.status === 200 && deniedResponse.status === 403 ? 'PASS' : 'FAIL';
    if (mapping.result === 'FAIL') mappingCheck(`${item.code}: mapping result`, false);
    if (authorizedResponse.status === 200) {
      const audit = await db.query(`SELECT organization_id,user_id FROM hms.audit_logs
        WHERE entity_id=$1 AND action=$2 ORDER BY created_at DESC LIMIT 1`, [item.entityId, item.auditAction]);
      const auditOk = audit.rowCount === 1 && audit.rows[0].organization_id === item.organizationId && audit.rows[0].user_id === item.actor.appUserId;
      mappingCheck(`${item.code}: audit actor and organization come from authenticated identity`, auditOk);
    }
  }

  const adminChecks = await Promise.all(cases.map((item) => api(item.route, {
    method: 'POST', token: admin.session.accessToken, body: item.body,
  })));
  mappingCheck('Administrator is denied all six dedicated workflow actions', adminChecks.every((response) => response.status === 403));
  mappingCheck('No-organization user is denied a Laboratory workflow action', (await api(cases[0].route, { method: 'POST', token: noOrgAccount.session.accessToken })).status === 401);

  const readable = await api('/api/v1/lab-results', { token: readOnly.session.accessToken });
  mappingCheck('Read-only Laboratory role can read results', readable.status === 200);
  const readOnlyMutations = await Promise.all(cases.map((item) => api(item.route, {
    method: 'POST', token: readOnly.session.accessToken, body: item.body,
  })));
  mappingCheck('Read-only Laboratory role cannot perform any workflow mutation', readOnlyMutations.every((response) => response.status === 403));

  const crossOrgSpecimen = await api(`/api/v1/specimens/${'b2000000-0000-4000-8000-000000000003'}/process`, {
    method: 'POST', token: labTech.session.accessToken,
  });
  const crossOrgResult = await api(`/api/v1/lab-results/${'b3000000-0000-4000-8000-000000000003'}/verify`, {
    method: 'POST', token: verifier.session.accessToken,
  });
  mappingCheck('Organization B Laboratory Technician cannot process an Organization A specimen', crossOrgSpecimen.status === 404, { status: crossOrgSpecimen.status });
  mappingCheck('Organization B Laboratory Verifier cannot verify an Organization A result', crossOrgResult.status === 404, { status: crossOrgResult.status });

  const spoofedSubmitAudit = await db.query(`SELECT al.organization_id,al.user_id FROM hms.audit_logs al
    WHERE al.entity_id=$1 AND al.action='lab_order.submitted' ORDER BY al.created_at DESC LIMIT 1`, [submitOrder.id]);
  mappingCheck('Spoofed organization and actor fields did not change submitted order audit identity', spoofedSubmitAudit.rowCount === 1
    && spoofedSubmitAudit.rows[0].organization_id === orgA && spoofedSubmitAudit.rows[0].user_id === seniorDoctor.appUserId);
  const spoofedCorrectionAudit = await db.query(`SELECT al.organization_id,al.user_id FROM hms.audit_logs al
    WHERE al.entity_id=$1 AND al.action='lab_result.corrected' ORDER BY al.created_at DESC LIMIT 1`, [correctResult]);
  mappingCheck('Spoofed organization and actor fields did not change correction audit identity', spoofedCorrectionAudit.rowCount === 1
    && spoofedCorrectionAudit.rows[0].organization_id === orgB && spoofedCorrectionAudit.rows[0].user_id === verifier.appUserId);

  const readOnlyRemoval = await db.query(`DELETE FROM hms.role_permissions rp USING hms.permissions p
    WHERE rp.permission_id=p.id AND rp.role_id=$1 AND p.code='lab_results.read' RETURNING rp.role_id`, [unauthorizedRoleId]);
  assert(readOnlyRemoval.rowCount === 1, 'Temporary read-only Laboratory permission could not be removed.');
  temporaryReadOnlyGranted = false;
  report.temporaryReadOnlyFixture.removedAfterTests = true;

  const afterAllGrants = await snapshotRolePermissions();
  report.rolePermissionSnapshotAfter = afterAllGrants;
  const beforeKeys = normalizedGrantKeys(beforeAllGrants);
  const afterKeys = normalizedGrantKeys(afterAllGrants);
  const added = afterKeys.filter((key) => !beforeKeys.includes(key));
  const removed = beforeKeys.filter((key) => !afterKeys.includes(key));
  report.rolePermissionDelta = {
    added,
    removed,
    expectedAdded: expectedKeys,
    matchesExpected: JSON.stringify(added) === JSON.stringify(expectedKeys) && removed.length === 0,
  };
  mappingCheck('Existing Laboratory and unrelated module role permissions are unchanged except for the six mappings', report.rolePermissionDelta.matchesExpected);
  mappingCheck('Temporary read-only Laboratory permission was removed', report.temporaryReadOnlyFixture.removedAfterTests);
  const afterWorkflowCount = await db.query('SELECT count(*)::int AS count FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.code=ANY($1::text[])', [workflowCodes]);
  report.mappingRowsAfter = afterWorkflowCount.rows[0].count;
  mappingCheck('Six intended workflow assignments remain after fixture cleanup', report.mappingRowsAfter === 6);

  const allPassed = report.checks.every((item) => item.passed) && report.roleMappings.every((item) => item.result === 'PASS');
  report.classification = allPassed ? 'A' : 'B';
  report.status = allPassed ? 'RBAC mapping validated in disposable environment' : 'RBAC mapping needs changes';
  await new Promise((resolve) => server.close(resolve));
  activeServer = null;
  await nextApp.close();
  activeNextApp = null;
  await db.end();
  activeDatabase = null;
  saveReport();
  console.log(JSON.stringify({ classification: report.classification, status: report.status, checks: report.checks.length, failed: report.checks.filter((item) => !item.passed).map((item) => item.name), report: 'tests/reports/laboratory-rbac-role-mapping-result.md' }));
  process.exit(report.classification === 'A' ? 0 : 1);
}

main().catch(async (error) => {
  report.classification = 'C';
  report.status = 'Unable to validate';
  report.error = safeError(error);
  console.error(JSON.stringify(report.error));
  if (activeServer?.listening) {
    activeServer.closeAllConnections?.();
    await Promise.race([
      new Promise((resolve) => activeServer.close(resolve)),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  }
  if (activeNextApp) await activeNextApp.close().catch(() => {});
  if (activeDatabase) {
    await activeDatabase.query(`DELETE FROM hms.role_permissions rp USING hms.permissions p,hms.roles r
      WHERE rp.permission_id=p.id AND rp.role_id=r.id AND (
        (r.organization_id=$1 AND r.code='senior_doctor' AND p.code='lab_orders.submit') OR
        (r.organization_id=$2 AND r.code='lab_technician' AND p.code IN ('specimens.process','specimens.reject')) OR
        (r.organization_id=$2 AND r.code='lab_verifier' AND p.code IN ('lab_results.verify','lab_results.correct','lab_results.critical_notify'))
      )`, [orgA, orgB]).catch(() => {});
    if (temporaryReadOnlyGranted) {
      await activeDatabase.query(`DELETE FROM hms.role_permissions rp USING hms.permissions p
        WHERE rp.permission_id=p.id AND rp.role_id=$1 AND p.code='lab_results.read'`, [unauthorizedRoleId]).catch(() => {});
    }
    await activeDatabase.end().catch(() => {});
  }
  try { saveReport(); } catch {}
  process.exit(1);
});
