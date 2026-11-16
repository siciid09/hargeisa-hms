/* eslint-disable @typescript-eslint/no-require-imports */
if (!process.env.HMS_MIGRATION_TEST_PROVISIONING_URL) {
  process.stderr.write('HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created.\n');
  process.exit(2);
}
/*
 * Local-only Emergency/Triage HTTP security verification.
 *
 * The application keeps its strict TLS database configuration. The isolated
 * Next worker applies a test-only adapter that permits only the helper-verified
 * local disposable target. The provisioning URL is not passed to that worker.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createEmergencyNextProcess } = require('./helpers/emergency-triage-next-process.cjs');
const { cleanupEmergencyBrowserProfile } = require('./helpers/emergency-browser-cleanup.cjs');
const {
  captureEmergencyWorkspaceTimeoutDiagnostics,
  createCdpClient,
  createCdpBrowserDiagnostics,
  createCdpNavigationFailureResult,
  safeCdpDiagnosticText,
} = require('./helpers/emergency-cdp-client.cjs');
const {
  buildEmergencyDiagnosticResult,
  describeEmergencyApiResponse,
  inspectEmergencyDispositionRenderText,
  inspectEmergencyReadOnlyPermissionsText,
  inspectEmergencyTriageRenderText,
  recordEmergencyBrowserVerificationFailure,
} = require('./helpers/emergency-triage-diagnostic-result.cjs');
const {
  inspectEmergencyReadOnlyContextState,
  switchEmergencyReadOnlyBrowserSession,
} = require('./helpers/emergency-readonly-browser-session.cjs');

const checks = [];
let fixture;
let nextServerProcess;
let jwksServer;
let browserDiagnostics = {
  status: 'not-started',
  navigation: {
    commandSent: false,
    acknowledged: false,
    outcome: 'not-started',
    command: null,
    socketEvents: [],
  },
  process: { exitConfirmed: false, exitCode: null, exitSignal: null },
  profile: { path: null, cleanup: null },
};
let nextShutdownDiagnostics = { status: 'not-requested', diagnostics: null, error: null };
const cleanupDiagnostics = {
  nextServer: { status: 'not-started' },
  postgresPool: { status: 'not-started' },
  jwksServer: { status: 'not-started' },
};
let disposableDatabaseCleanup = { status: 'not-started', cleaned: null, database: null, runId: null };
let deferredActionError;

function record(name, passed, detail = '') {
  checks.push({ name, status: passed ? 'PASS' : 'FAIL', ...(detail ? { detail } : {}) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!passed) throw new Error(`Check failed: ${name}`);
}

function recordBrowserBlocked(detail) {
  checks.push({ name: 'browser direct /emergency verification', status: 'BROWSER_ENVIRONMENT_BLOCKED', detail });
  console.log(`BLOCKED browser direct /emergency verification — ${detail}`);
}

function uuid() { return crypto.randomUUID(); }
function b64url(value) { return Buffer.from(JSON.stringify(value)).toString('base64url'); }

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

function signedToken(subject, privateKey, kid, issuer) {
  const header = b64url({ alg: 'ES256', typ: 'JWT', kid });
  const payload = b64url({ iss: issuer, aud: 'authenticated', sub: subject, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 900 });
  const unsigned = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${unsigned}.${signature}`;
}

async function listen(server, port = 0) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function closeServer(server) {
  if (!server?.listening) return;
  await new Promise((resolve) => server.close(resolve));
}

async function seedFixture(client) {
  const suffix = uuid();
  fixture = {
    organizations: [uuid(), uuid()],
    facilities: [uuid(), uuid()],
    patients: [uuid(), uuid(), uuid()],
    encounters: [uuid(), uuid(), uuid()],
    appUsers: [uuid(), uuid(), uuid()],
    usernames: [0, 1, 2].map((index) => `local_${suffix.slice(0, 8)}_${index}`),
    authUsers: [uuid(), uuid(), uuid()],
    staff: [uuid(), uuid(), uuid()],
    roles: [uuid(), uuid(), uuid()],
    userRoles: [],
    events: [],
    triage: [],
    permissionCodes: [
      'emergency_events.read', 'emergency_events.create', 'emergency_events.update',
      'triage_assessments.read', 'triage_assessments.create', 'triage_assessments.update',
    ],
  };
  const [orgA, orgB] = fixture.organizations;
  const [facilityA, facilityB] = fixture.facilities;
  const [patientA, patientA2, patientB] = fixture.patients;
  const [encounterA, encounterA2, encounterB] = fixture.encounters;
  const roleCodes = [`local_emergency_${suffix.slice(0, 8)}`, `local_denied_${suffix.slice(0, 8)}`, `local_emergency_b_${suffix.slice(0, 8)}`];

  await client.query('BEGIN');
  try {
    await client.query(`INSERT INTO hms.organizations (id,name) VALUES ($1,$2),($3,$4)`, [orgA, `Local Verification A ${suffix}`, orgB, `Local Verification B ${suffix}`]);
    await client.query(`INSERT INTO hms.facilities (id,organization_id,code,name) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)`, [facilityA, orgA, `LOCAL-A-${suffix.slice(0, 8)}`, 'Synthetic Verification Facility A', facilityB, orgB, `LOCAL-B-${suffix.slice(0, 8)}`, 'Synthetic Verification Facility B']);
    await client.query(`INSERT INTO hms.patients (id,organization_id,medical_record_number,first_name,last_name,status,identity_status) VALUES ($1,$2,$3,'Synthetic','Patient A','active','identified'),($4,$2,$5,'Synthetic','Patient A2','active','identified'),($6,$7,$8,'Synthetic','Patient B','active','identified')`, [patientA, orgA, `LOCAL-${suffix}-P1`, patientA2, `LOCAL-${suffix}-P2`, patientB, orgB, `LOCAL-${suffix}-PB`]);
    await client.query(`INSERT INTO hms.encounters (id,facility_id,patient_id,encounter_number,encounter_type,service_type,status) VALUES ($1,$2,$3,$4,'emergency','emergency','in_progress'),($5,$2,$6,$7,'emergency','emergency','in_progress'),($8,$9,$10,$11,'emergency','emergency','in_progress')`, [encounterA, facilityA, patientA, `LOCAL-${suffix}-A1`, encounterA2, patientA2, `LOCAL-${suffix}-A2`, encounterB, facilityB, patientB, `LOCAL-${suffix}-B1`]);

    const displayNames = ['Authorized A', 'Read-only A', 'Authorized B'];
    const organizations = [orgA, orgA, orgB];
    for (let index = 0; index < 3; index += 1) {
      await client.query(`INSERT INTO hms.app_users (id,auth_user_id,username,email,status) VALUES ($1,$2,$3,$4,'active')`, [fixture.appUsers[index], fixture.authUsers[index], fixture.usernames[index], `local-${suffix.slice(0, 8)}-${index}@invalid.example`]);
      await client.query(`INSERT INTO hms.staff (id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES ($1,$2,$3,$4,$5,$6,'active')`, [fixture.staff[index], organizations[index], fixture.appUsers[index], `LOCAL-${suffix}-${index}`, 'Synthetic', displayNames[index]]);
      await client.query(`INSERT INTO hms.roles (id,organization_id,code,name,is_system_role,active) VALUES ($1,$2,$3,$4,false,true)`, [fixture.roles[index], organizations[index], roleCodes[index], displayNames[index]]);
      const assignment = await client.query(`INSERT INTO hms.user_roles (user_id,role_id,facility_id,department_id,active) VALUES ($1,$2,NULL,NULL,true) RETURNING id`, [fixture.appUsers[index], fixture.roles[index]]);
      fixture.userRoles.push(assignment.rows[0].id);
    }

    const permissionIds = new Map();
    for (const code of fixture.permissionCodes) {
      const existing = await client.query(`SELECT id FROM hms.permissions WHERE code=$1`, [code]);
      if (existing.rows[0]) {
        permissionIds.set(code, existing.rows[0].id);
      } else {
        const inserted = await client.query(`INSERT INTO hms.permissions (code,name,module) VALUES ($1,$2,'emergency_triage') RETURNING id`, [code, code]);
        permissionIds.set(code, inserted.rows[0].id);
      }
    }

    const grantedCodes = fixture.permissionCodes;
    for (const code of grantedCodes) {
      const permissionId = permissionIds.get(code);
      await client.query(`INSERT INTO hms.role_permissions (role_id,permission_id) VALUES ($1,$2),($3,$2)`, [fixture.roles[0], permissionId, fixture.roles[2]]);
      if (code === 'emergency_events.read') {
        await client.query(`INSERT INTO hms.role_permissions (role_id,permission_id) VALUES ($1,$2)`, [fixture.roles[1], permissionId]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  fixture.tokenSubjects = fixture.authUsers;
}

async function api(base, path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    cache: 'no-store',
  });
  let bodyText;
  let bodyReadError = false;
  try { bodyText = await response.text(); } catch { bodyReadError = true; }
  let body;
  let jsonParseError = false;
  try { body = JSON.parse(bodyText); } catch { body = null; jsonParseError = true; }
  const contentType = response.headers.get('content-type') || '';
  return {
    status: response.status,
    body,
    bodyDiagnostic: describeEmergencyApiResponse({
      status: response.status,
      contentType,
      body,
      bodyText,
      bodyReadError,
      jsonParseError,
    }),
  };
}

async function browserVerification(base, tokens, fixtureIds) {
  const browserDiagnosticsEnabled = process.env.HMS_EMERGENCY_BROWSER_DIAGNOSTICS === '1';
  const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  if (!fs.existsSync(edgePath)) {
    browserDiagnostics = {
      ...browserDiagnostics,
      status: 'BROWSER_ENVIRONMENT_BLOCKED',
      navigation: { commandSent: false, acknowledged: false, outcome: 'not-sent' },
      error: 'Microsoft Edge executable was not found at its standard installation path.',
    };
    recordBrowserBlocked('Microsoft Edge executable was not found at its standard installation path.');
    return;
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-emergency-browser-'));
  browserDiagnostics = {
    status: 'running',
    navigation: {
      commandSent: false,
      acknowledged: false,
      outcome: 'not-sent',
      command: null,
      socketEvents: [],
      response: null,
      error: null,
      ...(browserDiagnosticsEnabled ? { workspaceTimeout: null, browserErrors: null } : {}),
    },
    process: { exitConfirmed: false, exitCode: null, exitSignal: null },
    profile: { path: profile, cleanup: null },
  };
  let browser;
  let socket;
  let cdpClient;
  let target;
  let pageNavigationCommandSent = false;
  let pageNavigationAcknowledged = false;
  let privilegedBootstrapIdentifier = null;
  let cdp;
  const browserErrorDiagnostics = createCdpBrowserDiagnostics({ enabled: browserDiagnosticsEnabled });
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Browser evaluation failed.');
    return result.result?.value;
  };
  const waitUntil = async (check, label, timeoutMs = 12000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        const value = await check();
        if (value) return value;
      } catch { /* Wait for the page and its client requests to settle. */ }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`Browser timed out waiting for ${label}.`);
  };
  try {
    browser = spawn(edgePath, [
      '--headless=new', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-features=Vulkan', '--no-first-run',
      '--no-default-browser-check', '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    const activePortFile = path.join(profile, 'DevToolsActivePort');
    await waitUntil(() => fs.existsSync(activePortFile), 'headless browser DevTools endpoint', 15000);
    const debuggingPort = Number(fs.readFileSync(activePortFile, 'utf8').split(/\r?\n/)[0]);
    if (!Number.isInteger(debuggingPort) || debuggingPort < 1 || debuggingPort > 65535) throw new Error('Headless Edge wrote an invalid DevTools port.');
    const versionResponse = await fetch(`http://127.0.0.1:${debuggingPort}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!versionResponse.ok) throw new Error(`DevTools endpoint returned HTTP ${versionResponse.status}.`);
    const newTarget = await fetch(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(1500) });
    if (!newTarget.ok) throw new Error(`Browser target creation failed with HTTP ${newTarget.status}.`);
    target = await newTarget.json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    cdpClient = createCdpClient(socket, {
      timeoutMs: 3000,
      onNavigationDiagnostic(command) {
        browserDiagnostics.navigation.command = command;
      },
      ...(browserDiagnosticsEnabled ? { onProtocolEvent: browserErrorDiagnostics.handleProtocolEvent } : {}),
    });
    browserDiagnostics.navigation.socketEvents = cdpClient.diagnostics.socketEvents;
    cdp = (method, params = {}) => cdpClient.send(method, params);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', (event) => {
        reject(new Error(safeCdpDiagnosticText(event?.error?.message || event?.message || 'WebSocket error')));
      }, { once: true });
    });

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const session = { accessToken: tokens[0], expiresAt: Date.now() + 900000, displayName: 'Synthetic Clinical User', email: 'synthetic-browser@invalid.example', account: { displayName: 'Synthetic Clinical User' } };
    const injection = `if (location.origin === ${JSON.stringify(base)}) sessionStorage.setItem('hms-session', ${JSON.stringify(JSON.stringify(session))});`;
    const bootstrapRegistration = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: injection });
    if (typeof bootstrapRegistration?.identifier !== 'string' || bootstrapRegistration.identifier.length === 0) {
      throw new Error('CDP did not return an identifier for the privileged session bootstrap.');
    }
    privilegedBootstrapIdentifier = bootstrapRegistration.identifier;
    pageNavigationCommandSent = true;
    browserDiagnostics.navigation.commandSent = true;
    browserDiagnostics.navigation.url = `${base}/emergency`;
    const navigationResponse = await cdp('Page.navigate', { url: `${base}/emergency` });
    pageNavigationAcknowledged = true;
    browserDiagnostics.navigation.acknowledged = true;
    browserDiagnostics.navigation.outcome = 'acknowledged';
    browserDiagnostics.navigation.response = navigationResponse;
    let pageText;
    try {
      pageText = await waitUntil(async () => {
        const text = await evaluate('document.body?.innerText || ""');
        return text.includes('Emergency & Triage') && text.includes('Episode opened') && text.includes('draft created') ? text : false;
      }, 'the authenticated Emergency workspace and clinical history');
    } catch (error) {
      const detail = `Authenticated Emergency workspace and clinical history did not appear after Page.navigate acknowledgement: ${safeCdpDiagnosticText(error?.message || 'Browser page verification failed.')}`;
      const failure = recordEmergencyBrowserVerificationFailure(checks, detail);
      if (failure.recorded) console.log(`FAIL ${failure.check.name} — ${failure.check.detail}`);
      if (browserDiagnosticsEnabled) {
        browserDiagnostics.navigation.workspaceTimeout = await captureEmergencyWorkspaceTimeoutDiagnostics({
          enabled: true,
          evaluate: (expression) => evaluate(expression),
        });
        browserDiagnostics.navigation.browserErrors = browserErrorDiagnostics.snapshot();
      }
      throw error;
    }
    record('browser direct /emergency workspace', pageText.includes('Active emergency queue') && pageText.includes('synthetic emergency'), 'headless Edge with SwiftShader; no application browser workaround');
    record('browser patient and encounter context', pageText.includes(fixtureIds.patient) && pageText.includes(fixtureIds.encounter), 'synthetic patient and encounter identifiers are rendered');
    const triageRender = inspectEmergencyTriageRenderText(pageText);
    const triageRenderPassed = Object.values(triageRender.fragmentPresence).every(Boolean);
    const triageRenderDetail = `finalized synthetic assessment and its history are visible; fragmentPresence=${JSON.stringify(triageRender.fragmentPresence)}; missingFragments=${JSON.stringify(triageRender.missingFragments)}`;
    record('browser Triage and history render', triageRenderPassed, triageRenderDetail);
    const dispositionRender = inspectEmergencyDispositionRenderText(pageText);
    const dispositionRenderPassed = Object.values(dispositionRender.fragmentPresence).every(Boolean);
    const dispositionRenderDetail = `authorized lifecycle action is visible; fragmentPresence=${JSON.stringify(dispositionRender.fragmentPresence)}; missingFragments=${JSON.stringify(dispositionRender.missingFragments)}`;
    record('browser disposition workflow renders', dispositionRenderPassed, dispositionRenderDetail);

    const invalidAssignment = await evaluate(`(() => { const field = document.querySelector('input[name="leadStaffId"]'); if (!field) return 'missing'; field.value = ${JSON.stringify(fixtureIds.crossOrgStaff)}; field.dispatchEvent(new Event('input', { bubbles: true })); field.form.requestSubmit(); return 'submitted'; })()`);
    if (invalidAssignment !== 'submitted') throw new Error('The Emergency assignment validation form was not available in the browser.');
    const alertText = await waitUntil(async () => {
      const alert = await evaluate('document.querySelector("[role=alert]")?.innerText || ""');
      return alert.includes('Assigned staff was not found') ? alert : false;
    }, 'the rendered validation error');
    record('browser validation error renders', alertText.includes('Assigned staff was not found'), 'cross-organization synthetic staff assignment is rejected and shown in the alert region');

    const sessionDenied = { ...session, accessToken: tokens[1] };
    const sessionSwitch = await switchEmergencyReadOnlyBrowserSession({
      cdp,
      evaluate,
      bootstrapIdentifier: privilegedBootstrapIdentifier,
      session: sessionDenied,
      expectedToken: tokens[1],
    });
    browserDiagnostics.readOnlyContext = { sessionSwitch };
    if (!sessionSwitch.privilegedBootstrapRemovalConfirmed || !sessionSwitch.storedSessionMatchesExpectedBeforeReload || !sessionSwitch.reloadRequested) {
      const contextState = inspectEmergencyReadOnlyContextState(sessionSwitch);
      browserDiagnostics.readOnlyContext = { ...browserDiagnostics.readOnlyContext, ...contextState };
      record(
        'browser permissions control available actions',
        false,
        `read-only identity switch did not complete; sessionContext=${JSON.stringify(contextState)}; failureStage=${sessionSwitch.failureStage}`,
      );
      throw new Error('Read-only browser identity switch failed before permission evaluation.');
    }

    let shellContextReady = false;
    try {
      await waitUntil(async () => {
        const state = await evaluate(`(() => { let saved = null; try { saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null'); } catch {} const visibleUsername = document.querySelector('.hospital-user-copy strong')?.textContent?.trim() || ''; return { storedSessionMatchesExpectedAfterReload: saved?.accessToken === ${JSON.stringify(tokens[1])}, shellIdentityMatchesExpected: visibleUsername === ${JSON.stringify(fixtureIds.readOnlyUsername)} }; })()`);
        browserDiagnostics.readOnlyContext = { ...browserDiagnostics.readOnlyContext, ...state };
        shellContextReady = state.storedSessionMatchesExpectedAfterReload === true && state.shellIdentityMatchesExpected === true;
        return shellContextReady ? state : false;
      }, 'the authenticated read-only shell context');
    } catch {
      shellContextReady = false;
    }

    let authContextProbe = { authContextReady: false, authContextIdentityMatches: false, authContextPermissionsMatch: false, authContextHttpStatus: null };
    try {
      authContextProbe = await evaluate(`(async () => { let saved = null; try { saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null'); } catch {} if (!saved?.accessToken) return { authContextReady: false, authContextIdentityMatches: false, authContextPermissionsMatch: false, authContextHttpStatus: null }; let response; try { response = await fetch('/api/v1/auth/context', { headers: { Authorization: 'Bearer ' + saved.accessToken }, cache: 'no-store' }); } catch { return { authContextReady: false, authContextIdentityMatches: false, authContextPermissionsMatch: false, authContextHttpStatus: null }; } let envelope = null; try { envelope = await response.json(); } catch {} const context = envelope?.success === true ? envelope.data : null; const permissions = Array.isArray(context?.permissions) ? context.permissions : null; return { authContextReady: response.ok && Boolean(context?.user) && Boolean(permissions), authContextIdentityMatches: context?.user?.username === ${JSON.stringify(fixtureIds.readOnlyUsername)}, authContextPermissionsMatch: Boolean(permissions) && permissions.length === 1 && permissions[0] === 'emergency_events.read', authContextHttpStatus: response.status }; })()`);
    } catch {
      // Keep the initialized false values; no response body or credential is retained.
    }
    const readOnlyContext = inspectEmergencyReadOnlyContextState({
      privilegedBootstrapRemovalConfirmed: sessionSwitch.privilegedBootstrapRemovalConfirmed,
      storedSessionMatchesExpectedBeforeReload: sessionSwitch.storedSessionMatchesExpectedBeforeReload,
      reloadRequested: sessionSwitch.reloadRequested,
      storedSessionMatchesExpectedAfterReload: browserDiagnostics.readOnlyContext?.storedSessionMatchesExpectedAfterReload === true,
      shellIdentityMatchesExpected: shellContextReady && browserDiagnostics.readOnlyContext?.shellIdentityMatchesExpected === true,
      authContextReady: authContextProbe.authContextReady,
      authContextIdentityMatches: authContextProbe.authContextIdentityMatches,
      authContextPermissionsMatch: authContextProbe.authContextPermissionsMatch,
    });
    browserDiagnostics.readOnlyContext = {
      ...browserDiagnostics.readOnlyContext,
      authContextHttpStatus: authContextProbe.authContextHttpStatus,
      ...readOnlyContext,
    };
    const deniedText = shellContextReady ? await evaluate('document.body?.innerText || ""') : '';
    const readOnlyPermissions = inspectEmergencyReadOnlyPermissionsText(deniedText);
    const readOnlyPermissionsPassed = readOnlyContext.failedChecks.length === 0 && Object.values(readOnlyPermissions.predicateResults).every(Boolean);
    const readOnlyPermissionsDetail = `read-only role can see queue and history but not create/update controls; sessionContext=${JSON.stringify(readOnlyContext)}; fragmentPresence=${JSON.stringify(readOnlyPermissions.fragmentPresence)}; predicateResults=${JSON.stringify(readOnlyPermissions.predicateResults)}; failedPredicates=${JSON.stringify(readOnlyPermissions.failedPredicates)}`;
    record('browser permissions control available actions', readOnlyPermissionsPassed, readOnlyPermissionsDetail);

    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const dimensions = await evaluate('({ viewport: window.innerWidth, document: document.documentElement.scrollWidth })');
    record('browser responsive layout has no page-level horizontal overflow', dimensions.document <= dimensions.viewport + 1, `viewport=${dimensions.viewport}, document=${dimensions.document}`);
  } catch (error) {
    browserDiagnostics.error = {
      name: safeCdpDiagnosticText(error.name || 'Error', 80),
      message: safeCdpDiagnosticText(error.message),
      ...(error.kind ? { kind: error.kind } : {}),
    };
    if (!pageNavigationCommandSent) {
      browserDiagnostics.status = 'BROWSER_ENVIRONMENT_BLOCKED';
      browserDiagnostics.navigation.outcome = 'not-sent';
      recordBrowserBlocked(`Headless Edge did not provide a usable loopback DevTools/browser session before Page.navigate was sent: ${error.message}`);
    } else if (!pageNavigationAcknowledged) {
      const result = createCdpNavigationFailureResult(error, browserDiagnostics.navigation.command);
      browserDiagnostics.status = result.browserStatus;
      browserDiagnostics.navigation.outcome = result.outcome;
      browserDiagnostics.navigation.error = {
        name: safeCdpDiagnosticText(error.name || 'Error', 80),
        kind: error.kind || 'unknown',
        ...result.error,
      };
      checks.push(result.check);
      console.log(`${result.check.status === 'FAIL' ? 'FAIL' : 'BLOCKED'} ${result.check.name} — ${result.check.detail}`);
      if (result.check.status === 'FAIL') throw new Error(`Check failed: ${result.check.name}`);
    } else {
      browserDiagnostics.status = 'FAIL';
      browserDiagnostics.navigation.outcome = 'acknowledged; subsequent browser verification failed';
      throw error;
    }
  } finally {
    if (cdpClient) browserDiagnostics.navigation.socketEvents = cdpClient.diagnostics.socketEvents;
    if (browserDiagnosticsEnabled) browserDiagnostics.navigation.browserErrors = browserErrorDiagnostics.snapshot();
    let cleanup;
    try {
      cleanup = await cleanupEmergencyBrowserProfile({
        browser,
        socket,
        closeBrowser: () => cdp('Browser.close'),
        profile,
      });
    } catch (error) {
      cleanup = {
        completed: false,
        removed: false,
        path: profile,
        removalAttempts: null,
        error: { code: error.code || 'unknown', message: error.message },
        detail: `Browser profile cleanup threw at ${profile} (${error.code || 'unknown'}): ${error.message}`,
      };
    }
    const exitCode = browser?.exitCode ?? null;
    const exitSignal = browser?.signalCode ?? null;
    browserDiagnostics.process = {
      exitConfirmed: exitCode !== null || exitSignal !== null,
      exitCode,
      exitSignal,
    };
    browserDiagnostics.profile = {
      path: profile,
      cleanup,
    };
    if (browserDiagnostics.status === 'running') {
      browserDiagnostics.status = cleanup.completed ? 'PASS' : 'FAIL';
    } else if (!cleanup.completed) {
      browserDiagnostics.cleanupStatus = 'FAIL';
    }
    checks.push({
      name: 'headless browser process and profile cleanup',
      status: cleanup.completed ? 'PASS' : 'FAIL',
      detail: JSON.stringify(cleanup),
    });
  }
}

async function main() {
  process.env.NODE_ENV = 'development';
  process.env.NEXT_TELEMETRY_DISABLED = '1';
  const migrationRunner = await import('../scripts/hms-migration-runner.mjs');
  const { withDisposablePostgres } = await import('./helpers/hms-disposable-postgres.mjs');
  const baselineInfo = await migrationRunner.readBaseline();
  const discovery = await migrationRunner.discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await migrationRunner.discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await fs.promises.readFile(path.resolve(__dirname, '..', discovery.manifest.baseline.schemaArtifact));
  let localResult;
  let replay;
  disposableDatabaseCleanup = { status: 'in-progress', cleaned: null, database: null, runId: null };
  try {
    replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId, adminIdentity }) => {
    disposableDatabaseCleanup = { status: 'in-progress', cleaned: null, database: target.database, runId };
    try {
      try {
      await client.query('BEGIN');
      try {
        await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
      await migrationRunner.recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: discovery.seeds, provisionerRunId: runId });
      await migrationRunner.applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: discovery.seeds, targetProjectRef: 'local-test' });

      process.env.DATABASE_URL = targetUrl;
      delete process.env.DATABASE_CA_FILE;
      const identity = client;
      const server = await identity.query(`SELECT current_database() AS database,current_user AS username,current_setting('port') AS port,current_setting('server_version_num') AS version_num,current_setting('ssl') AS ssl`);
      const verified = server.rows[0];
      record('exact disposable PostgreSQL target and version', verified.database === target.database && verified.username === adminIdentity.user && Number(verified.port) === 5433 && String(verified.version_num).startsWith('17') && verified.ssl === 'off', `database=${verified.database}, port=${verified.port}, major=${String(verified.version_num).slice(0,2)}, server_ssl=${verified.ssl}`);

  await seedFixture(identity);
  record('synthetic organization/user/role fixture created', true, 'two local-only organizations; three synthetic authenticated users; no production records');

  const keyPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const kid = `local-${uuid()}`;
  const publicJwk = keyPair.publicKey.export({ format: 'jwk' });
  const jwkSet = { keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }] };
  jwksServer = http.createServer((req, res) => {
    if (req.url === '/auth/v1/.well-known/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' });
      res.end(JSON.stringify(jwkSet));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const jwksPort = await listen(jwksServer);
  const issuer = `http://127.0.0.1:${jwksPort}/auth/v1`;
  process.env.SUPABASE_URL = `http://127.0.0.1:${jwksPort}`;
  process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;
  process.env.SUPABASE_ANON_KEY = 'local-test-only-unused';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'local-test-only-unused';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-only-unused';
  const tokens = fixture.tokenSubjects.map((subject) => signedToken(subject, keyPair.privateKey, kid, issuer));

  nextServerProcess = createEmergencyNextProcess({
    cwd: process.cwd(),
    env: process.env,
    diagnoseRequiredServerFiles: true,
    onUnexpectedExit(error) {
      checks.push({ name: 'isolated Next server stayed available', status: 'FAIL', detail: error.message });
    },
  });
  const nextServer = await nextServerProcess.start();
  const base = nextServer.base;
  record(
    'local JWT/JWKS and Next API server ready',
    true,
    'ES256 test key and JWKS served only from loopback; resolved isolated distDir=' + nextServer.distDir,
  );

  const [orgA, orgB] = fixture.organizations;
  const [patientA, patientA2] = fixture.patients;
  const [encounterA, encounterA2, encounterB] = fixture.encounters;
  const tokenA = tokens[0];
  const tokenDenied = tokens[1];
  const tokenB = tokens[2];

  const noToken = await api(base, '/api/v1/emergency-events');
  record('unauthenticated read rejected', noToken.status === 401, noToken.bodyDiagnostic);

  const read = await api(base, '/api/v1/emergency-events?limit=10', { token: tokenA });
  record('authenticated read', read.status === 200 && read.body?.success === true, `HTTP ${read.status}`);

  const deniedCreate = await api(base, `/api/v1/encounters/${encounterA}/emergency-events`, {
    method: 'POST', token: tokenDenied, headers: { 'Idempotency-Key': `${uuid()}` }, body: { patientId: patientA, eventType: 'synthetic denied' },
  });
  record('permission denial', deniedCreate.status === 403, `HTTP ${deniedCreate.status}`);

  const wrongOrganization = await api(base, '/api/v1/emergency-events?limit=10', { token: tokenA, headers: { 'X-Organization-Id': orgB } });
  record('wrong organization context rejected', wrongOrganization.status === 401, `HTTP ${wrongOrganization.status}`);

  const createAKey = `local-create-${uuid()}`;
  const createA = await api(base, `/api/v1/encounters/${encounterA}/emergency-events`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': createAKey, 'X-Request-Id': `local-request-${uuid()}` },
    body: { patientId: patientA, eventType: 'synthetic emergency', summary: 'Local-only security verification fixture' },
  });
  record('authenticated create', createA.status === 201 && createA.body?.success === true, `HTTP ${createA.status}`);
  const eventA = createA.body?.data?.id;
  assert.ok(eventA, 'Authorized local create must return an event id.');
  fixture.events.push(eventA);

  const replayA = await api(base, `/api/v1/encounters/${encounterA}/emergency-events`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': createAKey },
    body: { patientId: patientA, eventType: 'synthetic emergency', summary: 'Local-only security verification fixture' },
  });
  record('idempotency replay', replayA.status === 201 && replayA.body?.data?.id === eventA && replayA.body?.data?.replayed === true, `HTTP ${replayA.status}; same resource=${replayA.body?.data?.id === eventA}`);

  const invalidTransition = await api(base, `/api/v1/emergency-events/${eventA}/transitions`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-transition-${uuid()}` }, body: { expectedVersion: 1, targetState: 'in_care' },
  });
  record('invalid state transition rejected', invalidTransition.status === 409, `HTTP ${invalidTransition.status}`);

  const createB = await api(base, `/api/v1/encounters/${encounterB}/emergency-events`, {
    method: 'POST', token: tokenB, headers: { 'Idempotency-Key': `local-create-b-${uuid()}` }, body: { patientId: fixture.patients[2], eventType: 'synthetic cross-organization fixture' },
  });
  record('second synthetic organization resource created', createB.status === 201, `HTTP ${createB.status}`);
  const eventB = createB.body?.data?.id;
  assert.ok(eventB, 'Authorized organization B create must return an event id.');
  fixture.events.push(eventB);

  const crossOrganization = await api(base, `/api/v1/emergency-events/${eventB}`, { token: tokenA });
  record('cross-organization resource read rejected', crossOrganization.status === 404, `HTTP ${crossOrganization.status}`);

  const wrongPatient = await api(base, `/api/v1/encounters/${encounterA}/emergency-events`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-wrong-patient-${uuid()}` }, body: { patientId: patientA2, eventType: 'invalid synthetic test' },
  });
  record('wrong patient id rejected by encounter route', wrongPatient.status === 400, `HTTP ${wrongPatient.status}`);

  const wrongEncounter = await api(base, `/api/v1/patients/${patientA}/triage-assessments`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-wrong-encounter-${uuid()}` }, body: { patientId: patientA, encounterId: encounterA2, acuityLevel: 3 },
  });
  record('wrong encounter id rejected by patient route', wrongEncounter.status === 400, `HTTP ${wrongEncounter.status}`);

  const patientEncounterMismatch = await api(base, `/api/v1/patients/${patientA2}/triage-assessments`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-patient-mismatch-${uuid()}` }, body: { patientId: patientA2, encounterId: encounterA },
  });
  record('patient/encounter mismatch rejected', patientEncounterMismatch.status === 400, `HTTP ${patientEncounterMismatch.status}`);

  const spoofedStaff = await api(base, `/api/v1/encounters/${encounterA}/emergency-events`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-spoofed-staff-${uuid()}` }, body: { patientId: patientA, leadStaffId: fixture.staff[2], eventType: 'invalid assignment fixture' },
  });
  record('cross-organization staff assignment rejected', spoofedStaff.status === 404, `HTTP ${spoofedStaff.status}`);

  const spoofBody = await api(base, `/api/v1/emergency-events/${eventA}/triage-assessments`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-spoof-body-${uuid()}` },
    body: { acuityLevel: 3, actorUserId: fixture.authUsers[2], assessedByStaffId: fixture.staff[2] },
  });
  record('spoofed actor/staff body fields rejected', spoofBody.status === 400, `HTTP ${spoofBody.status}`);

  const triageCreate = await api(base, `/api/v1/emergency-events/${eventA}/triage-assessments`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-triage-${uuid()}`, 'X-Actor-User-Id': fixture.authUsers[2] },
    body: { acuityLevel: 3, chiefComplaint: 'Synthetic verification', arrivalModeCode: 'walk_in', painScore: 2, consciousnessCode: 'alert' },
  });
  record('authenticated triage create with forged actor header', triageCreate.status === 201 && triageCreate.body?.success === true, `HTTP ${triageCreate.status}`);
  const triageId = triageCreate.body?.data?.id;
  assert.ok(triageId, 'Authorized local triage create must return an assessment id.');
  fixture.triage.push(triageId);

  const finalization = await api(base, `/api/v1/triage-assessments/${triageId}/finalize`, {
    method: 'POST', token: tokenA, headers: { 'Idempotency-Key': `local-finalize-${uuid()}` }, body: { expectedVersion: 1 },
  });
  record('triage finalization', finalization.status === 200 && finalization.body?.data?.assessmentStatus === 'finalized', `HTTP ${finalization.status}`);

  const history = await api(base, `/api/v1/triage-assessments/${triageId}/history`, { token: tokenA });
  record('triage history endpoint', history.status === 200 && Array.isArray(history.body?.data?.items) && history.body.data.items.length >= 2, `HTTP ${history.status}; entries=${history.body?.data?.items?.length ?? 0}`);

  const actorHistory = await identity.query(`SELECT actor_user_id,actor_staff_id FROM hms.triage_assessment_history WHERE triage_assessment_id=$1 ORDER BY sequence_number DESC LIMIT 1`, [triageId]);
  record('authenticated actor attribution resists spoofing', actorHistory.rows[0]?.actor_user_id === fixture.appUsers[0] && actorHistory.rows[0]?.actor_staff_id === fixture.staff[0], 'history actor equals authenticated app user/staff, not forged header/body');

  const finalizedMutation = await api(base, `/api/v1/triage-assessments/${triageId}`, {
    method: 'PATCH', token: tokenA, headers: { 'Idempotency-Key': `local-finalized-edit-${uuid()}` }, body: { expectedVersion: 2, notes: 'attempted finalized mutation' },
  });
  record('finalized triage immutability enforced', finalizedMutation.status === 409, `HTTP ${finalizedMutation.status}`);

  const patch = await api(base, `/api/v1/emergency-events/${eventA}`, {
    method: 'PATCH', token: tokenA, headers: { 'Idempotency-Key': `local-version-first-${uuid()}` }, body: { expectedVersion: 2, summary: 'Versioned synthetic update' },
  });
  record('versioned update succeeds', patch.status === 200 && patch.body?.data?.version === 3, `HTTP ${patch.status}`);
  const stale = await api(base, `/api/v1/emergency-events/${eventA}`, {
    method: 'PATCH', token: tokenA, headers: { 'Idempotency-Key': `local-version-stale-${uuid()}` }, body: { expectedVersion: 2, summary: 'Stale synthetic update' },
  });
  record('stale version conflict enforced', stale.status === 409, `HTTP ${stale.status}`);

  const eventHistory = await api(base, `/api/v1/emergency-events/${eventA}/history`, { token: tokenA });
  record('Emergency audit history endpoint', eventHistory.status === 200 && Array.isArray(eventHistory.body?.data?.items) && eventHistory.body.data.items.length >= 2, `HTTP ${eventHistory.status}; entries=${eventHistory.body?.data?.items?.length ?? 0}`);
  const audit = await identity.query(`SELECT count(*)::int AS count FROM hms.audit_logs WHERE organization_id=$1 AND (entity_id=$2 OR entity_id=$3)`, [orgA, eventA, triageId]);
  record('audit rows created for Emergency and Triage actions', audit.rows[0]?.count >= 4, `rows=${audit.rows[0]?.count ?? 0}`);

  const deleteAttempt = await api(base, `/api/v1/triage-assessments/${triageId}`, { method: 'DELETE', token: tokenA });
  record('clinical DELETE rejected', deleteAttempt.status === 405, `HTTP ${deleteAttempt.status}`);

  await browserVerification(base, tokens, { patient: patientA, encounter: encounterA, crossOrgStaff: fixture.staff[2], readOnlyUsername: fixture.usernames[1] });
  nextServerProcess.assertRunning();

      localResult = { localTarget: { database: verified.database, host: '127.0.0.1', port: 5433, postgresMajor: String(verified.version_num).slice(0, 2), serverSsl: verified.ssl }, checks };
      } catch (error) {
        deferredActionError = error;
      }
    } finally {
      try {
        await shutdown();
      } catch (error) {
        deferredActionError ||= error;
      }
    }
    return localResult;
    } });
  } catch (error) {
    if (disposableDatabaseCleanup.status === 'in-progress') {
      const cleanupFailed = /Disposable database cleanup failed/i.test(error.message);
      disposableDatabaseCleanup = {
        status: cleanupFailed ? 'failed' : 'not-confirmed',
        cleaned: cleanupFailed ? false : null,
        database: disposableDatabaseCleanup.database,
        runId: disposableDatabaseCleanup.runId,
        ...(cleanupFailed ? { error: error.message } : { detail: 'The helper did not return its cleanup receipt.' }),
      };
    }
    throw error;
  }
  disposableDatabaseCleanup = {
    status: replay.cleaned === true ? 'confirmed' : 'not-confirmed',
    cleaned: replay.cleaned === true,
    database: replay.database,
    runId: replay.runId,
  };
  record('ownership-marked disposable database cleanup', replay.cleaned === true, 'helper confirms removal of this run-owned database');
  if (deferredActionError) throw deferredActionError;
  return replay.result;
}

async function shutdown() {
  if (nextServerProcess) {
    cleanupDiagnostics.nextServer = { status: 'attempted' };
    try {
      const diagnostics = await nextServerProcess.stop();
      nextShutdownDiagnostics = { status: 'completed', diagnostics, error: null };
      cleanupDiagnostics.nextServer = { status: 'completed', diagnostics };
      checks.push({
        name: 'isolated Next server shutdown',
        status: diagnostics.gracefulShutdownRequestedAt
          && diagnostics.childExitConfirmed
          && diagnostics.childExitCode === 0
          ? 'PASS'
          : 'FAIL',
        detail: JSON.stringify(diagnostics),
      });
    } catch (error) {
      const diagnostics = error.shutdownDiagnostics || null;
      nextShutdownDiagnostics = { status: 'failed', diagnostics, error: error.message };
      cleanupDiagnostics.nextServer = { status: 'failed', diagnostics, error: error.message };
      checks.push({
        name: 'isolated Next server shutdown',
        status: 'FAIL',
        detail: JSON.stringify({ diagnostics, error: error.message }),
      });
    }
  } else {
    cleanupDiagnostics.nextServer = { status: 'not-started' };
  }
  if (global.pgPool) {
    cleanupDiagnostics.postgresPool = { status: 'attempted' };
    try {
      await global.pgPool.end();
      cleanupDiagnostics.postgresPool = { status: 'completed' };
    } catch (error) {
      cleanupDiagnostics.postgresPool = { status: 'failed', error: error.message };
    }
  } else {
    cleanupDiagnostics.postgresPool = { status: 'not-started' };
  }
  cleanupDiagnostics.jwksServer = { status: 'attempted' };
  try {
    await closeServer(jwksServer);
    cleanupDiagnostics.jwksServer = { status: 'completed' };
  } catch (error) {
    cleanupDiagnostics.jwksServer = { status: 'failed', error: error.message };
    throw error;
  }
}

main().then((result) => {
  const diagnosticResult = buildEmergencyDiagnosticResult({
    status: checks.some((check) => check.status === 'FAIL')
      ? 'FAIL'
      : checks.some((check) => check.status === 'BROWSER_ENVIRONMENT_BLOCKED')
        ? 'COMPLETE_WITH_ENVIRONMENT_LIMITATION'
        : 'PASS',
    localTarget: result.localTarget,
    checks,
    browserDiagnostics,
    nextShutdownDiagnostics,
    cleanupDiagnostics,
    disposableDatabaseCleanup,
  });
  console.log(JSON.stringify(diagnosticResult));
  process.exit(diagnosticResult.status === 'FAIL' ? 1 : 0);
}).catch(async (error) => {
  console.log(JSON.stringify(buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks,
    browserDiagnostics,
    nextShutdownDiagnostics,
    cleanupDiagnostics,
    disposableDatabaseCleanup,
    error: error.message,
  })));
  process.exit(1);
});
