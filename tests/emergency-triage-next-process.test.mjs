import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  applyEmergencyIsolatedDevConfig,
  captureActiveResourceDiagnostics,
  classifyEmergencyDiagnosticLifecycle,
  closeWorkerResources,
  createEmergencyNextProcess,
  createEmergencyNextOutputDiagnostics,
  createStartupFailureSummary,
  createWorkerShutdownHandler,
  finishWorkerShutdown,
  installEmergencyNextTypeConfigIsolation,
  normalizeActiveResourceDiagnostics,
  normalizeEmergencyNextOutputDiagnostics,
  normalizePatientVisitRequestErrorDiagnostics,
} = require('./helpers/emergency-triage-next-process.cjs');
const patientVisitRequestErrors = require('./helpers/patient-visit-request-error-diagnostics.cjs');
const {
  cleanupPatientVisitBrowser,
  createPatientVisitBrowserLifecycleTracker,
  observePatientVisitBrowserSocketClose,
  snapshotPatientVisitBrowserLifecycle,
  summarizePatientVisitResponseCloseTiming,
} = require('./helpers/patient-visit-continuity-browser.cjs');
const { createPatientVisitWorkerHttpDiagnostics } = require('./helpers/patient-visit-worker-http-diagnostics.cjs');
const {
  captureEmergencyWorkspaceTimeoutDiagnostics,
  classifyCdpNavigationFailure,
  createCdpBrowserDiagnostics,
  createCdpClient,
  createCdpNavigationFailureResult,
} = require('./helpers/emergency-cdp-client.cjs');
const { cleanupEmergencyBrowserProfile } = require('./helpers/emergency-browser-cleanup.cjs');
const {
  inspectEmergencyReadOnlyContextState,
  switchEmergencyReadOnlyBrowserSession,
} = require('./helpers/emergency-readonly-browser-session.cjs');
const { installRequiredServerFilesDiagnostic } = require('./helpers/emergency-required-manifest-diagnostic.cjs');
const { installEmergencyNextTypeGenerationSerialization } = require('./helpers/emergency-next-type-generation-serialization.cjs');
const {
  buildEmergencyDiagnosticResult,
  describeEmergencyApiResponse,
  inspectEmergencyDispositionRenderText,
  inspectEmergencyReadOnlyPermissionsText,
  inspectEmergencyTriageRenderText,
  recordEmergencyBrowserVerificationFailure,
} = require('./helpers/emergency-triage-diagnostic-result.cjs');
const loadNextConfig = require('next/dist/server/config').default;
const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');

test('required-server-files diagnostics are disabled unless explicitly enabled for the worker', () => {
  const fsModule = { readFileSync() { return 'unchanged'; } };
  const originalReadFileSync = fsModule.readFileSync;
  let diagnosticCount = 0;
  const disabled = installRequiredServerFilesDiagnostic({
    distDir: path.resolve('isolated-output', 'dev'),
    fsModule,
    onDiagnostic: () => { diagnosticCount += 1; },
  });
  assert.deepEqual({ enabled: disabled.enabled, installed: disabled.installed }, { enabled: false, installed: false });
  assert.equal(fsModule.readFileSync, originalReadFileSync);
  assert.equal(fsModule.readFileSync('unrelated.json'), 'unchanged');
  assert.equal(diagnosticCount, 0);

  let workerArgs;
  createEmergencyNextProcess({
    env: {},
    forkChild: (_script, args) => {
      workerArgs = args;
      return createFakeChild();
    },
  });
  assert.deepEqual(workerArgs, ['--worker']);
  createEmergencyNextProcess({
    env: {},
    diagnoseRequiredServerFiles: true,
    forkChild: (_script, args) => {
      workerArgs = args;
      return createFakeChild();
    },
  });
  assert.deepEqual(workerArgs, ['--worker', '--diagnose-required-server-files']);
});

test('required-server-files diagnostics capture only exact-path ENOENT with bounded redacted stack and preserve the original error', () => {
  const distDir = path.resolve('isolated-output', 'dev');
  const target = path.join(distDir, 'required-server-files.json');
  const unrelated = path.join(distDir, 'routes-manifest.json');
  const originalError = Object.assign(new Error(`ENOENT: ${target}`), { code: 'ENOENT' });
  const unrelatedError = Object.assign(new Error('unrelated missing file'), { code: 'ENOENT' });
  const fsModule = {
    readFileSync(file) {
      if (path.resolve(file) === target) throw originalError;
      if (path.resolve(file) === unrelated) throw unrelatedError;
      return 'unrelated result';
    },
  };
  const diagnostics = [];
  const stackLines = [
    'Error: manifest open failed',
    'Bearer abc.def_xyz-123==',
    'postgresql://test-user:test-password@127.0.0.1:5433/test',
    ...Array.from({ length: 20 }, (_, index) => `    at frame${index} (worker.js:${index + 1}:1)`),
  ];
  const installation = installRequiredServerFilesDiagnostic({
    enabled: true,
    distDir,
    fsModule,
    stackProvider: () => stackLines.join('\n'),
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });
  assert.equal(installation.installed, true);

  assert.throws(() => fsModule.readFileSync(target), (error) => error === originalError);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].operation, 'fs.readFileSync');
  assert.equal(diagnostics[0].path, target);
  assert.equal(diagnostics[0].errorCode, 'ENOENT');
  assert.ok(diagnostics[0].stack.split('\n').length <= 12);
  assert.ok(diagnostics[0].stack.length <= 2400);
  assert.doesNotMatch(diagnostics[0].stack, /abc\.def_xyz|test-password|postgresql:\/\/test-user/i);

  assert.throws(() => fsModule.readFileSync(unrelated), (error) => error === unrelatedError);
  assert.equal(fsModule.readFileSync(path.join(distDir, 'present.json')), 'unrelated result');
  assert.equal(diagnostics.length, 1, 'unrelated filesystem operations must not be reported');
  installation.restore();
});

test('required-server-files diagnostic callback failures do not replace the original ENOENT', () => {
  const distDir = path.resolve('isolated-output', 'dev');
  const target = path.join(distDir, 'required-server-files.json');
  const originalError = Object.assign(new Error('missing manifest'), { code: 'ENOENT' });
  const fsModule = { readFileSync() { throw originalError; } };
  const installation = installRequiredServerFilesDiagnostic({
    enabled: true,
    distDir,
    fsModule,
    onDiagnostic() { throw new Error('diagnostic transport failure'); },
  });
  assert.throws(() => fsModule.readFileSync(target), (error) => error === originalError);
  installation.restore();
});

test('isolated Next parent retains sanitized required-server-files access diagnostics through shutdown', async () => {
  const child = createFakeChild();
  child.send = (message) => {
    if (message?.type === 'shutdown') {
      queueMicrotask(() => {
        child.connected = false;
        child.emit('message', {
          type: 'patient-profile-http-diagnostics',
          diagnostics: {
            available: true,
            requestObservation: 'observed',
            events: [{
              routeLabel: 'patient-profile-route',
              method: 'GET',
              routePatternMatched: true,
              requestReceivedAt: '2026-11-02T06:00:00.000Z',
              responseStatusCode: 200,
              responseFinishedAt: '2026-11-02T06:00:00.025Z',
              responseClosedAt: null,
              elapsedMs: 25,
              outcome: 'completed',
              responseCompleted: true,
              pendingAtWorkerShutdown: false,
              privatePath: '/patients/private-id?token=secret',
            }],
          },
        });
        child.emit('message', {
          type: 'stopped',
          additionalDiagnostics: {
            patientProfileRequestErrors: {
              available: true,
              events: [{
                routeLabel: 'patient-profile-route',
                method: 'GET',
                observedAt: '2026-11-02T06:00:00.010Z',
                errorName: 'TypeError',
                errorCode: 'ERR_SYNTHETIC',
                stackFrames: [{ source: 'patient-profile', line: 42, column: 7 }],
                routeType: 'render',
                routerKind: 'App Router',
                routeSource: 'patient-profile-page',
                message: 'patient-id-and-query-must-not-survive',
              }],
              droppedEventCount: 0,
              truncated: false,
            },
          },
        });
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    }
    return true;
  };
  const nextProcess = createEmergencyNextProcess({
    env: {},
    diagnoseRequiredServerFiles: true,
    capturePatientProfileRequestErrors: true,
    forkChild: (_script, args, options) => {
      assert.deepEqual(args, ['--worker', '--diagnose-required-server-files']);
      assert.equal(options.env.HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS, '1');
      queueMicrotask(() => child.emit('message', {
        type: 'ready',
        port: 43210,
        distDir: path.join('.next-emergency-local-verification', 'dev'),
      }));
      return child;
    },
  });
  await nextProcess.start();
  child.emit('message', {
    type: 'required-server-files-access',
    diagnostic: {
      operation: 'fs.readFileSync',
      path: path.resolve('another-output', 'dev', 'required-server-files.json'),
      errorCode: 'ENOENT',
      stack: 'Error\n    at unrelatedCaller (worker.js:1:1)',
    },
  });
  child.emit('message', {
    type: 'required-server-files-access',
    diagnostic: {
      operation: 'fs.readFileSync',
      path: path.resolve('.next-emergency-local-verification', 'dev', 'required-server-files.json'),
      errorCode: 'ENOENT',
      capturedAt: '2026-10-28T15:00:00.000Z',
      stack: 'Error\n    at loadManifest (next.js:1:1)\nBearer abc.def_xyz-123==',
    },
  });

  const diagnostics = await nextProcess.stop();
  assert.equal(diagnostics.requiredServerFilesAccessCount, 1);
  assert.equal(diagnostics.requiredServerFilesAccesses.length, 1);
  assert.equal(diagnostics.requiredServerFilesAccesses[0].operation, 'fs.readFileSync');
  assert.equal(diagnostics.requiredServerFilesAccesses[0].errorCode, 'ENOENT');
  assert.match(diagnostics.requiredServerFilesAccesses[0].stack, /loadManifest/);
  assert.doesNotMatch(JSON.stringify(diagnostics), /abc\.def_xyz/);
  assert.equal(diagnostics.childExitConfirmed, true);
  assert.equal(diagnostics.childExitCode, 0);
  assert.equal(diagnostics.patientProfileHttpDiagnostics.requestObservation, 'observed');
  assert.equal(diagnostics.patientProfileHttpDiagnostics.events[0].routePatternMatched, true);
  assert.equal(diagnostics.patientProfileHttpDiagnostics.events[0].responseStatusCode, 200);
  assert.doesNotMatch(JSON.stringify(diagnostics.patientProfileHttpDiagnostics), /private-id|token|secret|privatePath/);
  assert.equal(diagnostics.patientProfileRequestErrors.available, true);
  assert.equal(diagnostics.patientProfileRequestErrors.eventCount, 1);
  assert.deepEqual(diagnostics.patientProfileRequestErrors.events[0].stackFrames, [
    { source: 'patient-profile', line: 42, column: 7 },
  ]);
  assert.doesNotMatch(JSON.stringify(diagnostics.patientProfileRequestErrors), /patient-id-and-query|message/);
});

test('opt-in Patient Visit request-error diagnostics remain bounded, sanitized, and callback-safe', () => {
  const {
    MAX_DIAGNOSTIC_CHARS,
    REQUEST_ERROR_LIFECYCLE_SYMBOL,
    REQUEST_ERROR_RECORDER_SYMBOL,
    createPatientVisitRequestErrorDiagnostics,
  } = patientVisitRequestErrors;
  const envName = 'HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS';
  const source = fs.readFileSync(new URL('../src/instrumentation.ts', import.meta.url), 'utf8')
    .replace("import type { Instrumentation } from 'next';", '')
    .replace('export const onRequestError: Instrumentation.onRequestError =', 'const onRequestError =')
    .replace('export async function register()', 'async function register()'); // background jobs (note 94) are not part of this check

  const disabledCollector = createPatientVisitRequestErrorDiagnostics({ enabled: true });
  const disabledSandbox = { process: { env: {} } };
  disabledSandbox[Symbol.for(REQUEST_ERROR_LIFECYCLE_SYMBOL)] = disabledCollector;
  disabledSandbox[Symbol.for(REQUEST_ERROR_RECORDER_SYMBOL)] = (error, request, context) => {
    disabledCollector.record(error, request, context);
  };
  const disabledHook = runInNewContext(`${source}\nonRequestError`, disabledSandbox);
  disabledHook(new Error('must-not-be-recorded'), {
    path: '/patients/private-id?token=private-token', method: 'GET', headers: { authorization: 'Bearer secret' },
  }, { routeType: 'render' });
  assert.deepEqual(disabledCollector.snapshot(), {
    available: true,
    eventCount: 0,
    events: [],
    droppedEventCount: 0,
    truncated: false,
    instrumentationLifecycle: {
      recorderEnabled: true,
      instrumentationModuleLoaded: false,
      callbackInvoked: 0,
      routeFiltered: 0,
      recorded: 0,
      recordingFailed: 0,
    },
  });

  let observedAt = Date.parse('2026-11-02T06:00:00.000Z');
  const diagnostics = createPatientVisitRequestErrorDiagnostics({ enabled: true, now: () => observedAt++ });
  const enabledSandbox = { process: { env: { [envName]: '1' } } };
  enabledSandbox[Symbol.for(REQUEST_ERROR_LIFECYCLE_SYMBOL)] = diagnostics;
  enabledSandbox[Symbol.for(REQUEST_ERROR_RECORDER_SYMBOL)] = (error, request, context) => {
    return diagnostics.record(error, request, context);
  };
  const enabledHook = runInNewContext(`${source}\nonRequestError`, enabledSandbox);
  const privateMessage = 'patient private-id MRN-123456 token=secret-token';
  const privateStack = [
    `Error: ${privateMessage}`,
    '    at render (C:\\private\\patient-profile.tsx:42:7)',
    '    at render (C:\\private\\hospital-shell.tsx:55:9)',
    '    at render (C:\\private\\page.tsx:18:3)',
    '    at render (C:\\private\\patient-radiology-history.tsx:31:4)',
    '    at render (C:\\private\\unrelated-module.tsx:4:4)',
  ].join('\n');
  enabledHook({ name: 'TypeError', code: 'ERR_SYNTHETIC', message: privateMessage, stack: privateStack }, {
    path: '/patients/private-id?token=private-token',
    method: 'GET',
    headers: { authorization: 'Bearer secret-token', cookie: 'private-cookie' },
  }, { routerKind: 'App Router', routeType: 'render', routePath: '/patients/[patientId]' });
  enabledHook(new Error('unrelated route must be excluded'), {
    path: '/appointments?patientId=private-id', method: 'GET', headers: { authorization: 'secret' },
  }, { routerKind: 'App Router', routeType: 'render' });
  enabledHook(new Error('malformed request metadata must not escape'), {
    path: { privatePath: '/patients/private-id' },
    method: { privateMethod: 'GET' },
    headers: { authorization: 'private-header', cookie: 'private-cookie' },
  }, { routerKind: 'private-router-kind', routeType: 'private-route-type', routePath: '/patients/private-id' });
  assert.equal(diagnostics.record(new Error('filtered result must be explicit'), {
    path: '/appointments', method: 'GET',
  }, {}), 'filtered');

  const captured = diagnostics.snapshot();
  assert.equal(captured.eventCount, 1);
  assert.equal(captured.events[0].routeLabel, 'patient-profile-route');
  assert.equal(captured.events[0].method, 'GET');
  assert.equal(captured.events[0].errorName, 'TypeError');
  assert.equal(captured.events[0].errorCode, 'ERR_SYNTHETIC');
  assert.equal(captured.events[0].routeType, 'render');
  assert.equal(captured.events[0].routerKind, 'App Router');
  assert.equal(captured.events[0].routeSource, 'patient-profile-page');
  assert.deepEqual(captured.events[0].stackFrames, [
    { source: 'patient-profile', line: 42, column: 7 },
    { source: 'hospital-shell', line: 55, column: 9 },
    { source: 'patient-profile-page', line: 18, column: 3 },
    { source: 'patient-radiology-history', line: 31, column: 4 },
  ]);
  assert.doesNotMatch(JSON.stringify(captured), /private-id|MRN-123456|private-token|secret-token|private-cookie|private-header|privateMethod|privatePath|private-router-kind|private-route-type|malformed request metadata|unrelated-module|must-not-be-recorded/);
  assert.doesNotMatch(JSON.stringify(captured), /"message"|"stack"|C:\\\\private/);
  assert.deepEqual(captured.instrumentationLifecycle, {
    recorderEnabled: true,
    instrumentationModuleLoaded: true,
    callbackInvoked: 3,
    routeFiltered: 2,
    recorded: 1,
    recordingFailed: 0,
  });

  const missingDetails = createPatientVisitRequestErrorDiagnostics({ enabled: true, now: () => observedAt++ });
  assert.equal(missingDetails.record({ name: 'Error', message: 'not retained' }, {
    path: '/patients/synthetic-id', method: 'GET', headers: { authorization: 'secret' },
  }, {}), 'recorded');
  assert.equal(missingDetails.snapshot().events[0].errorCode, null);
  assert.equal(missingDetails.snapshot().events[0].stackFrames, null);

  const bounded = createPatientVisitRequestErrorDiagnostics({ enabled: true, now: () => observedAt++ });
  const longSafeStack = Array(6).fill('    at render (C:\\src\\patient-profile.tsx:10000000:10000000)').join('\n');
  for (let index = 0; index < 12; index += 1) {
    bounded.record({ name: 'TypeError', code: 'ERR_SYNTHETIC', stack: longSafeStack }, {
      path: `/patients/synthetic-${index}`, method: 'GET', headers: { cookie: 'must-not-appear' },
    }, { routeType: 'render', routerKind: 'App Router', routePath: '/patients/[patientId]' });
  }
  const boundedSnapshot = bounded.snapshot();
  assert.ok(boundedSnapshot.events.length <= 8);
  assert.ok(boundedSnapshot.droppedEventCount >= 4);
  assert.ok(JSON.stringify(boundedSnapshot).length <= MAX_DIAGNOSTIC_CHARS);
  assert.ok(boundedSnapshot.events.every((event) => event.stackFrames.length <= 4));
  assert.equal(normalizePatientVisitRequestErrorDiagnostics(boundedSnapshot).available, true);

  const failingRecorderSandbox = { process: { env: { [envName]: '1' } } };
  const failingCollector = createPatientVisitRequestErrorDiagnostics({ enabled: true, now: () => observedAt++ });
  failingRecorderSandbox[Symbol.for(REQUEST_ERROR_LIFECYCLE_SYMBOL)] = failingCollector;
  failingRecorderSandbox[Symbol.for(REQUEST_ERROR_RECORDER_SYMBOL)] = () => { throw new Error(privateMessage); };
  const failingRecorderHook = runInNewContext(`${source}\nonRequestError`, failingRecorderSandbox);
  assert.doesNotThrow(() => failingRecorderHook(new Error(privateMessage), {
    path: '/patients/id', method: 'GET', headers: { authorization: 'secret' },
  }, { routeType: 'render' }));
  assert.deepEqual(failingCollector.snapshot().instrumentationLifecycle, {
    recorderEnabled: true,
    instrumentationModuleLoaded: true,
    callbackInvoked: 1,
    routeFiltered: 0,
    recorded: 0,
    recordingFailed: 1,
  });
  assert.doesNotMatch(JSON.stringify(failingCollector.snapshot()), /patient private-id|MRN-123456|secret-token|private-cookie/);
});

test('Patient Visit instrumentation lifecycle distinguishes module load, callback outcomes, and bounded repetition', () => {
  const {
    REQUEST_ERROR_LIFECYCLE_SYMBOL,
    REQUEST_ERROR_RECORDER_SYMBOL,
    createPatientVisitRequestErrorDiagnostics,
  } = patientVisitRequestErrors;
  const source = fs.readFileSync(new URL('../src/instrumentation.ts', import.meta.url), 'utf8')
    .replace("import type { Instrumentation } from 'next';", '')
    .replace('export const onRequestError: Instrumentation.onRequestError =', 'const onRequestError =')
    .replace('export async function register()', 'async function register()'); // background jobs (note 94) are not part of this check
  const diagnostics = createPatientVisitRequestErrorDiagnostics({ enabled: true });

  const notEvaluated = diagnostics.snapshot().instrumentationLifecycle;
  assert.equal(notEvaluated.recorderEnabled, true);
  assert.equal(notEvaluated.instrumentationModuleLoaded, false);
  assert.equal(notEvaluated.callbackInvoked, 0);

  const sandbox = { process: { env: { HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS: '1' } } };
  sandbox[Symbol.for(REQUEST_ERROR_LIFECYCLE_SYMBOL)] = diagnostics;
  sandbox[Symbol.for(REQUEST_ERROR_RECORDER_SYMBOL)] = diagnostics.record;
  const hook = runInNewContext(`${source}\nonRequestError`, sandbox);
  assert.deepEqual(diagnostics.snapshot().instrumentationLifecycle, {
    recorderEnabled: true,
    instrumentationModuleLoaded: true,
    callbackInvoked: 0,
    routeFiltered: 0,
    recorded: 0,
    recordingFailed: 0,
  });

  // Repeated module-load notifications are idempotent; callback counts saturate safely.
  diagnostics.markInstrumentationModuleLoaded();
  diagnostics.markInstrumentationModuleLoaded();
  for (let index = 0; index < 10005; index += 1) {
    hook(new Error('private error text'), {
      path: '/unrelated/private-path?token=private-token',
      method: 'GET',
      headers: { authorization: 'private-header' },
    }, { routeType: 'render' });
  }
  const repeated = diagnostics.snapshot();
  assert.deepEqual(repeated.instrumentationLifecycle, {
    recorderEnabled: true,
    instrumentationModuleLoaded: true,
    callbackInvoked: 9999,
    routeFiltered: 9999,
    recorded: 0,
    recordingFailed: 0,
  });
  assert.equal(repeated.eventCount, 0);
  assert.doesNotMatch(JSON.stringify(repeated), /private-path|private-token|private-header|private error text/);
});

test('Patient Visit browser cleanup timestamps mark actual close boundaries and compare safely with response close', async () => {
  const baseTime = Date.parse('2026-11-02T06:30:00.000Z');
  let clock = baseTime;
  const now = () => clock++;
  const makeResponse = () => {
    const response = new EventEmitter();
    response.statusCode = 500;
    return response;
  };
  const makeBrowserResources = () => {
    const browser = new EventEmitter();
    browser.exitCode = 0;
    browser.signalCode = null;
    const socket = new EventEmitter();
    socket.readyState = 1;
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    const lifecycle = createPatientVisitBrowserLifecycleTracker(browser, { now });
    observePatientVisitBrowserSocketClose(socket, lifecycle);
    const client = { send: (method) => {
      assert.equal(method, 'Browser.close');
      return Promise.resolve({});
    } };
    return { browser, socket, lifecycle, client };
  };
  const removeProfile = () => {};
  const profile = path.join(os.tmpdir(), `hms-patient-visit-cleanup-test-${process.pid}`);

  // A response closes before cleanup begins and before Browser.close is sent.
  const earlierResponseDiagnostics = createPatientVisitWorkerHttpDiagnostics({ now });
  const earlierResponse = makeResponse();
  earlierResponseDiagnostics.observe({ url: '/patients/synthetic-id?token=private', method: 'GET' }, earlierResponse);
  earlierResponse.emit('close');
  const earlierResponseAt = earlierResponseDiagnostics.snapshot().events[0].responseClosedAt;
  const before = makeBrowserResources();
  const beforeCleanup = await cleanupPatientVisitBrowser({
    ...before, profile, removeProfile,
  });
  const beforeSnapshot = snapshotPatientVisitBrowserLifecycle(before.lifecycle, before.browser);
  const beforeTiming = summarizePatientVisitResponseCloseTiming(
    earlierResponseDiagnostics.snapshot(), beforeSnapshot,
  );
  assert.equal(beforeCleanup.completed, true);
  assert.ok(Date.parse(earlierResponseAt) < Date.parse(beforeSnapshot.browserCloseCommandSentAt));
  assert.ok(Date.parse(beforeSnapshot.browserCleanupStartedAt) <= Date.parse(beforeSnapshot.browserCloseCommandSentAt));
  assert.ok(Date.parse(beforeSnapshot.browserCloseCommandSentAt) <= Date.parse(beforeSnapshot.browserCloseCommandCompletedAt));
  assert.ok(Date.parse(beforeSnapshot.browserCloseCommandCompletedAt) <= Date.parse(beforeSnapshot.browserConnectionClosedAt));
  assert.equal(beforeTiming.comparisons[0].relation, 'before-browser-close');
  assert.equal(beforeTiming.comparisons[0].causalAssessment, 'undetermined');

  // A response closes after Browser.close has been sent; both timestamps remain independently visible.
  const afterResponseDiagnostics = createPatientVisitWorkerHttpDiagnostics({ now });
  const afterResponse = makeResponse();
  afterResponseDiagnostics.observe({ url: '/patients/synthetic-id', method: 'GET' }, afterResponse);
  const after = makeBrowserResources();
  const afterCleanup = await cleanupPatientVisitBrowser({
    ...after, profile, removeProfile,
  });
  afterResponse.emit('close');
  const afterSnapshot = snapshotPatientVisitBrowserLifecycle(after.lifecycle, after.browser);
  const afterResponseAt = afterResponseDiagnostics.snapshot().events[0].responseClosedAt;
  const afterTiming = summarizePatientVisitResponseCloseTiming(
    afterResponseDiagnostics.snapshot(), afterSnapshot,
  );
  assert.equal(afterCleanup.completed, true);
  assert.ok(Date.parse(afterSnapshot.browserCloseCommandSentAt) < Date.parse(afterResponseAt));
  assert.equal(afterTiming.comparisons[0].relation, 'after-browser-close');

  // When neither boundary occurs, the report retains nulls and invents no ordering.
  const pendingDiagnostics = createPatientVisitWorkerHttpDiagnostics({ now });
  const pendingResponse = makeResponse();
  pendingDiagnostics.observe({ url: '/patients/synthetic-id', method: 'GET' }, pendingResponse);
  const pendingAtWorker = pendingDiagnostics.snapshot().events[0];
  const pendingLifecycle = createPatientVisitBrowserLifecycleTracker(null, { now });
  const pendingBrowser = snapshotPatientVisitBrowserLifecycle(pendingLifecycle, null);
  assert.equal(pendingAtWorker.responseClosedAt, null);
  assert.equal(pendingBrowser.browserCloseCommandSentAt, null);
  assert.equal(pendingBrowser.browserConnectionClosedAt, null);
  assert.equal(summarizePatientVisitResponseCloseTiming(
    pendingDiagnostics.snapshot(), pendingBrowser,
  ).comparisons[0].relation, 'unavailable');
  assert.doesNotThrow(() => JSON.stringify({ pendingAtWorker, pendingBrowser }));
  assert.doesNotMatch(JSON.stringify({ pendingAtWorker, pendingBrowser }), /synthetic-id|token=private/);
});

function createFakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.connected = true;
  child.send = () => true;
  child.kill = () => {
    queueMicrotask(() => {
      child.emit('exit', 1, null);
      child.emit('close', 1, null);
    });
    return true;
  };
  return child;
}

function createFakeBrowser() {
  const browser = new EventEmitter();
  browser.exitCode = null;
  browser.signalCode = null;
  browser.kill = () => true;
  return browser;
}

function createFakeWebSocket() {
  const socket = new EventEmitter();
  socket.addEventListener = socket.on.bind(socket);
  socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
  return socket;
}

function createFakePostgresClientType(state) {
  return class FakePostgresClient {
    constructor(options) {
      this.admin = options.application_name === 'hms-disposable-test-provisioner';
    }

    async connect() {}
    async end() {}

    async query(sql) {
      const statement = String(sql).trim();
      if (statement === 'BEGIN TRANSACTION READ ONLY' || statement === 'ROLLBACK') {
        return { rows: [], rowCount: null };
      }
      if (statement.startsWith('SELECT current_database() AS database_name')) {
        return {
          rows: [{
            database_name: this.admin ? 'postgres' : state.targetName,
            database_user: 'hms_test_provisioner',
            server_version: '17.11',
            data_directory: 'C:\\pgsql\\hms-test-data',
            transaction_read_only: 'on',
            server_address: '127.0.0.1',
            server_port: 5433,
          }],
          rowCount: 1,
        };
      }
      if (statement.includes('FROM pg_namespace')) {
        return {
          rows: [{ user_schemas: 0, user_relations: 0, user_routines: 0, user_types: 0 }],
          rowCount: 1,
        };
      }
      if (statement.startsWith('SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname=$1)')) {
        return { rows: [{ exists: false }], rowCount: 1 };
      }
      if (statement.startsWith('CREATE DATABASE ')) {
        state.targetName = statement.match(/^CREATE DATABASE "([^"]+)"$/)?.[1];
        return { rows: [], rowCount: null };
      }
      if (statement.startsWith('COMMENT ON DATABASE ')) {
        state.comment = statement.match(/ IS '([^']+)'$/)?.[1];
        return { rows: [], rowCount: null };
      }
      if (statement.startsWith('SELECT d.datname, shobj_description')) {
        return {
          rows: state.targetName && !state.dropped
            ? [{ datname: state.targetName, database_comment: state.comment }]
            : [],
          rowCount: state.targetName && !state.dropped ? 1 : 0,
        };
      }
      if (statement.startsWith('DROP DATABASE ')) {
        state.droppedName = statement.match(/^DROP DATABASE "([^"]+)" WITH \(FORCE\)$/)?.[1];
        state.dropped = true;
        return { rows: [], rowCount: null };
      }
      throw new Error('Unexpected SQL in mock-only regression test: ' + statement);
    }
  };
}

test('Emergency isolated distDir and loopback HMR origin update the config reused by Next router initialization', async () => {
  const priorStandaloneConfig = process.env.__NEXT_PRIVATE_STANDALONE_CONFIG;
  let projectConfig;
  let originalProjectDistDir;
  let originalProjectDistDirRoot;
  let originalAllowedDevOrigins;
  delete process.env.__NEXT_PRIVATE_STANDALONE_CONFIG;

  try {
    const phase = PHASE_DEVELOPMENT_SERVER;
    const projectDir = process.cwd();
    projectConfig = await loadNextConfig(phase, projectDir, { silent: true });
    originalProjectDistDir = projectConfig.distDir;
    originalProjectDistDirRoot = projectConfig.distDirRoot;
    originalAllowedDevOrigins = projectConfig.allowedDevOrigins;
    const originalOrigins = Array.isArray(originalAllowedDevOrigins)
      ? [...originalAllowedDevOrigins]
      : [];
    const isolatedConfig = applyEmergencyIsolatedDevConfig(projectConfig);

    assert.strictEqual(isolatedConfig, projectConfig, 'the cached config object must be updated in place');
    assert.equal(projectConfig.distDirRoot, '.next-emergency-local-verification');
    assert.equal(projectConfig.distDir, path.join('.next-emergency-local-verification', 'dev'));
    assert.deepEqual(
      projectConfig.allowedDevOrigins,
      originalOrigins.includes('127.0.0.1') ? originalOrigins : [...originalOrigins, '127.0.0.1'],
    );
    assert.equal(projectConfig.allowedDevOrigins.filter((origin) => origin === '127.0.0.1').length, 1);
    const routerConfig = await loadNextConfig(phase, projectDir, { silent: false });
    assert.strictEqual(routerConfig, projectConfig, 'the router config lookup must reuse the updated cache entry');
    assert.equal(routerConfig.distDir, path.join('.next-emergency-local-verification', 'dev'));
    assert.deepEqual(routerConfig.allowedDevOrigins, projectConfig.allowedDevOrigins);
    assert.equal(
      path.resolve(projectDir, routerConfig.distDir, 'lock'),
      path.resolve(projectDir, '.next-emergency-local-verification', 'dev', 'lock'),
    );
    assert.notEqual(originalProjectDistDir, routerConfig.distDir);
  } finally {
    if (projectConfig) {
      projectConfig.distDir = originalProjectDistDir;
      projectConfig.distDirRoot = originalProjectDistDirRoot;
      if (originalAllowedDevOrigins === undefined) delete projectConfig.allowedDevOrigins;
      else projectConfig.allowedDevOrigins = originalAllowedDevOrigins;
    }
    if (priorStandaloneConfig === undefined) delete process.env.__NEXT_PRIVATE_STANDALONE_CONFIG;
    else process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = priorStandaloneConfig;
  }
});

test('isolated type generation redirects Next configuration writes away from normal project files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-next-config-isolation-'));
  const distDir = path.join(root, '.next-emergency-local-verification', 'dev');
  const rootTsconfigPath = path.join(root, 'tsconfig.json');
  const rootNextEnvPath = path.join(root, 'next-env.d.ts');
  const aliasTargetPath = path.join(root, 'src', 'components', 'modules', 'patient-profile.ts');
  const aliasImportingPath = path.join(root, 'src', 'app', '(hospital)', 'patients', '[patientId]', 'page.ts');
  const normalGeneratedTypePath = path.join(root, '.next', 'types', 'normal-route.d.ts');
  const normalDevGeneratedTypePath = path.join(root, '.next', 'dev', 'types', 'normal-dev-route.d.ts');
  const isolatedRootGeneratedTypePath = path.join(root, '.next-emergency-local-verification', 'types', 'isolated-root-route.d.ts');
  const isolatedGeneratedTypePath = path.join(distDir, 'types', 'isolated-route.d.ts');
  const originalTsconfig = JSON.stringify({
    compilerOptions: {
      paths: { '@/*': ['./src/*'] },
    },
    include: ['next-env.d.ts', '.next/types/**/*.ts', '.next/dev/types/**/*.ts'],
    exclude: ['node_modules', '.next-emergency-*/**', 'next-env.emergency-isolated-*.d.ts'],
  });
  const originalNextEnv = 'normal next-env baseline';
  fs.writeFileSync(rootTsconfigPath, originalTsconfig);
  fs.writeFileSync(rootNextEnvPath, originalNextEnv);
  fs.mkdirSync(path.dirname(aliasTargetPath), { recursive: true });
  fs.mkdirSync(path.dirname(aliasImportingPath), { recursive: true });
  fs.writeFileSync(aliasTargetPath, 'export const PatientProfile = 1;');
  fs.writeFileSync(aliasImportingPath, "import { PatientProfile } from '@/components/modules/patient-profile'; export { PatientProfile };");
  fs.mkdirSync(path.dirname(normalGeneratedTypePath), { recursive: true });
  fs.mkdirSync(path.dirname(normalDevGeneratedTypePath), { recursive: true });
  fs.mkdirSync(path.dirname(isolatedRootGeneratedTypePath), { recursive: true });
  fs.mkdirSync(path.dirname(isolatedGeneratedTypePath), { recursive: true });
  fs.writeFileSync(normalGeneratedTypePath, 'export type NormalGeneratedRoute = "/normal";');
  fs.writeFileSync(normalDevGeneratedTypePath, 'export type NormalDevGeneratedRoute = "/normal-dev";');
  fs.writeFileSync(isolatedRootGeneratedTypePath, 'export type IsolatedRootGeneratedRoute = "/isolated-root";');
  fs.writeFileSync(isolatedGeneratedTypePath, 'export type IsolatedGeneratedRoute = "/isolated";');
  let isolatedEnvPath;
  let releaseWrite;
  const deferredWrite = new Promise((resolve) => { releaseWrite = resolve; });
  const fsModule = {
    mkdirSync: fs.mkdirSync.bind(fs),
    writeFileSync: fs.writeFileSync.bind(fs),
    existsSync: fs.existsSync.bind(fs),
    unlinkSync: fs.unlinkSync.bind(fs),
    promises: {
      writeFile(file, ...args) {
        if (isolatedEnvPath && path.resolve(file) === isolatedEnvPath) {
          return deferredWrite.then(() => fs.promises.writeFile(file, ...args));
        }
        return fs.promises.writeFile(file, ...args);
      },
    },
  };
  const config = { typescript: { ignoreBuildErrors: false, tsconfigPath: undefined } };
  const originalTypescript = config.typescript;
  let isolation;

  try {
    isolation = installEmergencyNextTypeConfigIsolation({
      enabled: true,
      projectDir: root,
      distDir,
      config,
      fsModule,
    });
    isolatedEnvPath = isolation.isolatedNextEnvPath;
    assert.equal(isolation.enabled, true);
    assert.notEqual(config.typescript.tsconfigPath, 'tsconfig.json');
    assert.equal(path.resolve(root, config.typescript.tsconfigPath), isolation.workerTsconfigPath);
    assert.equal(config.typescript.ignoreBuildErrors, false);
    assert.equal(fs.readFileSync(rootTsconfigPath, 'utf8'), originalTsconfig);

    const pendingWrite = fsModule.promises.writeFile(rootNextEnvPath, 'generated isolated declaration references');
    assert.equal(isolation.snapshot().activeNextEnvWrites, 1);
    let drained = false;
    const drainedPromise = isolation.waitForIdle().then(() => { drained = true; });
    await Promise.resolve();
    assert.equal(drained, false, 'shutdown drain must wait for redirected next-env writes');
    releaseWrite();
    await pendingWrite;
    await drainedPromise;
    assert.equal(drained, true);
    assert.equal(fs.readFileSync(rootNextEnvPath, 'utf8'), originalNextEnv);
    assert.equal(
      fs.readFileSync(isolation.isolatedNextEnvPath, 'utf8'),
      'generated isolated declaration references',
    );

    const workerConfig = JSON.parse(fs.readFileSync(isolation.workerTsconfigPath, 'utf8'));
    assert.equal(path.dirname(isolation.workerTsconfigPath), root, 'the generated worker config is stored in the project root');
    assert.equal(workerConfig.extends, './tsconfig.json', 'the worker extends the project config with a portable relative reference');
    assert.equal(
      path.resolve(path.dirname(isolation.workerTsconfigPath), workerConfig.extends),
      rootTsconfigPath,
      'the generated extends reference resolves to this project fixture tsconfig on Windows',
    );
    assert.equal(fs.existsSync(isolation.workerTsconfigPath), true, 'the helper wrote the generated worker config');
    assert.ok(workerConfig.include.includes(path.basename(isolation.isolatedNextEnvPath)));
    assert.ok(workerConfig.include.includes('.next-emergency-local-verification/types/**/*.ts'));
    assert.ok(workerConfig.include.includes('.next-emergency-local-verification/dev/types/**/*.ts'));
    assert.ok(workerConfig.include.includes('**/*.ts'));
    assert.ok(workerConfig.exclude.includes('.next/**'));
    assert.ok(workerConfig.exclude.includes('next-env.d.ts'));
    assert.ok(!workerConfig.exclude.some((entry) => entry.startsWith('.next-emergency-')));
    const ts = require('typescript');
    const parsedWorkerConfig = ts.getParsedCommandLineOfConfigFile(
      isolation.workerTsconfigPath,
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } },
    );
    assert.ok(parsedWorkerConfig, 'TypeScript should parse the generated worker config');
    const aliasResolution = ts.resolveModuleName(
      '@/components/modules/patient-profile',
      aliasImportingPath,
      parsedWorkerConfig.options,
      ts.sys,
    );
    assert.equal(
      path.resolve(aliasResolution.resolvedModule?.resolvedFileName || ''),
      aliasTargetPath,
      'the inherited @/* alias resolves using the generated worker config',
    );
    const normalizedTypeFiles = parsedWorkerConfig.fileNames.map((file) => path.resolve(file).replaceAll('\\', '/').toLowerCase());
    const normalizedPath = (file) => path.resolve(file).replaceAll('\\', '/').toLowerCase();
    assert.ok(normalizedTypeFiles.includes(normalizedPath(isolation.isolatedNextEnvPath)), 'the generated isolated sidecar must be included');
    assert.ok(!normalizedTypeFiles.includes(path.resolve(rootNextEnvPath).replaceAll('\\', '/').toLowerCase()), 'the broad TypeScript globs must not include the normal root next-env.d.ts');
    assert.ok(normalizedTypeFiles.includes(normalizedPath(isolatedRootGeneratedTypePath)), 'isolated root generated types must be included');
    assert.ok(normalizedTypeFiles.includes(normalizedPath(isolatedGeneratedTypePath)), 'isolated development generated types must be included');
    assert.ok(!normalizedTypeFiles.includes(normalizedPath(normalGeneratedTypePath)), 'normal .next/types must not enter the isolated worker program');
    assert.ok(!normalizedTypeFiles.includes(normalizedPath(normalDevGeneratedTypePath)), 'normal .next/dev/types must not enter the isolated worker program');
    assert.deepEqual(isolation.snapshot(), {
      enabled: true,
      workerTsconfigPath: isolation.workerTsconfigPath,
      isolatedNextEnvPath: isolation.isolatedNextEnvPath,
      rootNextEnvRedirected: true,
      rootTsconfigRedirected: true,
      activeNextEnvWrites: 0,
      nextEnvWriteFailures: 0,
    });
  } finally {
    isolation?.dispose();
    assert.strictEqual(config.typescript, originalTypescript);
    if (isolation) {
      assert.equal(fs.existsSync(isolation.workerTsconfigPath), false);
      assert.equal(fs.existsSync(isolation.isolatedNextEnvPath), false);
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isolated Next type-generation batches serialize deferred route and validator writes coherently', async () => {
  const root = path.resolve(os.tmpdir(), 'hms-type-generation-serialization-regression');
  const routePath = path.join(root, 'types', 'routes.d.ts');
  const validatorPath = path.join(root, 'types', 'validator.ts');
  const pendingWrites = [];
  const output = new Map();
  const activeByPath = new Map();
  const calls = [];
  let overlappingWrites = 0;
  let activeCallbacks = 0;
  let maxActiveCallbacks = 0;
  const fakeFs = {
    promises: {
      writeFile(destination, contents) {
        const active = (activeByPath.get(destination) || 0) + 1;
        activeByPath.set(destination, active);
        if (active > 1) overlappingWrites += 1;
        calls.push({ destination, contents });
        return new Promise((resolve, reject) => {
          pendingWrites.push({
            destination,
            contents,
            resolve() {
              output.set(destination, contents);
              activeByPath.set(destination, activeByPath.get(destination) - 1);
              resolve();
            },
            reject(error) {
              activeByPath.set(destination, activeByPath.get(destination) - 1);
              reject(error);
            },
          });
        });
      },
    },
  };
  const TestEmitter = class extends EventEmitter {};
  const serialization = installEmergencyNextTypeGenerationSerialization({
    enabled: true,
    distDir: root,
    emitterClass: TestEmitter,
    fsModule: fakeFs,
    registrationStack: () => 'at setup (D:\\workspace\\node_modules\\next\\dist\\server\\lib\\router-utils\\setup-dev-bundler.js:303:12)',
  });
  const emitter = new TestEmitter();
  emitter.on('aggregated', async (batch) => {
    activeCallbacks += 1;
    maxActiveCallbacks = Math.max(maxActiveCallbacks, activeCallbacks);
    try {
      await fakeFs.promises.writeFile(routePath, `routes-${batch}`);
      await fakeFs.promises.writeFile(validatorPath, `validator-${batch}`);
    } finally {
      activeCallbacks -= 1;
    }
  });
  const waitForCalls = async (count) => {
    for (let turn = 0; turn < 20 && calls.length < count; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(calls.length, count, `expected ${count} ordered type-file writes`);
  };

  try {
    emitter.emit('aggregated', 'first');
    emitter.emit('aggregated', 'second');
    await waitForCalls(1);
    assert.deepEqual(calls.map(({ contents }) => contents), ['routes-first']);
    pendingWrites[0].resolve();
    await waitForCalls(2);
    assert.deepEqual(calls.map(({ contents }) => contents), ['routes-first', 'validator-first']);
    pendingWrites[1].resolve();
    await waitForCalls(3);
    assert.deepEqual(calls.map(({ contents }) => contents), ['routes-first', 'validator-first', 'routes-second']);
    pendingWrites[2].resolve();
    await waitForCalls(4);
    assert.deepEqual(calls.map(({ contents }) => contents), [
      'routes-first', 'validator-first', 'routes-second', 'validator-second',
    ]);
    pendingWrites[3].resolve();

    const generated = await serialization.waitForGenerationComplete();
    assert.equal(overlappingWrites, 0);
    assert.equal(maxActiveCallbacks, 1);
    assert.equal(generated.callbacksCompleted, 2);
    assert.equal(generated.files.every((file) => file.writesCompleted === 2), true);
    assert.equal(generated.files.every((file) => file.maxConcurrentWrites === 1), true);
    assert.equal(output.get(routePath), 'routes-second');
    assert.equal(output.get(validatorPath), 'validator-second');
    assert.equal(generated.complete, true);
  } finally {
    serialization.dispose();
  }
});

test('isolated type-generation write failures remain observable and prevent generation success', async () => {
  const root = path.resolve(os.tmpdir(), 'hms-type-generation-write-failure-regression');
  const routePath = path.join(root, 'types', 'routes.d.ts');
  const validatorPath = path.join(root, 'types', 'validator.ts');
  const writeError = Object.assign(new Error('simulated validator write failure'), { code: 'EIO' });
  const fakeFs = {
    promises: {
      async writeFile(destination) {
        if (destination === validatorPath) throw writeError;
        return undefined;
      },
    },
  };
  const TestEmitter = class extends EventEmitter {};
  const serialization = installEmergencyNextTypeGenerationSerialization({
    enabled: true,
    distDir: root,
    emitterClass: TestEmitter,
    fsModule: fakeFs,
    registrationStack: () => 'at setup (D:\\workspace\\node_modules\\next\\dist\\server\\lib\\router-utils\\setup-dev-bundler.js:303:12)',
  });
  const emitter = new TestEmitter();
  emitter.on('aggregated', async () => {
    try {
      await fakeFs.promises.writeFile(routePath, 'complete routes');
      await fakeFs.promises.writeFile(validatorPath, 'incomplete validator');
    } catch {
      // Next's later aggregation path logs a write error and handles the callback rejection.
    }
  });

  try {
    emitter.emit('aggregated');
    const idle = await serialization.waitForIdle();
    assert.equal(idle.callbacksCompleted, 1);
    assert.equal(idle.files.find((file) => file.name === 'validator.ts').writesCompleted, 0);
    assert.deepEqual(idle.writeFailures, [{ file: 'validator.ts', code: 'EIO', message: 'simulated validator write failure' }]);
    await assert.rejects(serialization.waitForGenerationComplete(), /validator\.ts EIO/);
    assert.equal(serialization.snapshot().complete, false);
  } finally {
    serialization.dispose();
  }
});

test('type-generation serialization is opt-in and filters unrelated listeners and destinations', async () => {
  const root = path.resolve(os.tmpdir(), 'hms-type-generation-filter-regression');
  const writes = [];
  const fakeFs = { promises: { async writeFile(destination) { writes.push(destination); } } };
  const TestEmitter = class extends EventEmitter {};
  const originalOn = TestEmitter.prototype.on;
  const disabled = installEmergencyNextTypeGenerationSerialization({ emitterClass: TestEmitter, fsModule: fakeFs });
  assert.equal(disabled.enabled, false);
  assert.equal(TestEmitter.prototype.on, originalOn);
  disabled.dispose();

  const serialization = installEmergencyNextTypeGenerationSerialization({
    enabled: true,
    distDir: root,
    emitterClass: TestEmitter,
    fsModule: fakeFs,
    registrationStack: () => 'at unrelatedListener (D:\\workspace\\other\\watcher.js:1:1)',
  });
  const emitter = new TestEmitter();
  let calls = 0;
  emitter.on('aggregated', () => { calls += 1; });
  emitter.emit('aggregated');
  emitter.emit('aggregated');
  await fakeFs.promises.writeFile(path.join(root, 'types', 'unrelated.d.ts'), 'unrelated');
  assert.equal(calls, 2);
  assert.equal(serialization.snapshot().callbackRegistrations, 0);
  assert.equal(serialization.snapshot().files.every((file) => file.writesStarted === 0), true);
  assert.deepEqual(writes, [path.join(root, 'types', 'unrelated.d.ts')]);
  serialization.dispose();
});

test('browser profile removal waits for confirmed graceful process exit', async () => {
  const browser = createFakeBrowser();
  const order = [];
  const result = await cleanupEmergencyBrowserProfile({
    browser,
    socket: { readyState: 1, close() { order.push('socket-close'); } },
    async closeBrowser() {
      order.push('browser-close-request');
      setImmediate(() => {
        browser.exitCode = 0;
        browser.emit('exit', 0, null);
      });
    },
    profile: path.join(os.tmpdir(), 'hms-emergency-browser-graceful-mock'),
    gracefulTimeoutMs: 100,
    removeProfile() {
      assert.notEqual(browser.exitCode, null, 'profile removal must wait until Edge exits');
      order.push('profile-remove');
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.removed, true);
  assert.deepEqual(order, ['browser-close-request', 'socket-close', 'profile-remove']);
});

test('browser profile removal retries a transient EPERM and succeeds', async () => {
  let attempts = 0;
  const result = await cleanupEmergencyBrowserProfile({
    browser: Object.assign(createFakeBrowser(), { exitCode: 0 }),
    profile: path.join(os.tmpdir(), 'hms-emergency-browser-transient-mock'),
    removeProfile() {
      attempts += 1;
      if (attempts === 1) {
        const error = new Error('profile handle is temporarily busy');
        error.code = 'EPERM';
        throw error;
      }
    },
    sleep: async () => {},
  });

  assert.equal(attempts, 2);
  assert.equal(result.removalAttempts, 2);
  assert.equal(result.completed, true);
  assert.equal(result.removed, true);
});

test('persistent EPERM preserves the browser profile and reports its removal failure', async () => {
  let attempts = 0;
  const result = await cleanupEmergencyBrowserProfile({
    browser: Object.assign(createFakeBrowser(), { exitCode: 0 }),
    profile: path.join(os.tmpdir(), 'hms-emergency-browser-persistent-mock'),
    maxRemovalRetries: 2,
    removeProfile() {
      attempts += 1;
      const error = new Error('profile remains locked');
      error.code = 'EPERM';
      throw error;
    },
    sleep: async () => {},
  });

  assert.equal(attempts, 3);
  assert.equal(result.removalAttempts, 3);
  assert.equal(result.completed, false);
  assert.equal(result.removed, false);
  assert.match(result.detail, /profile preserved/);
  assert.equal(result.path, path.join(os.tmpdir(), 'hms-emergency-browser-persistent-mock'));
  assert.deepEqual(result.error, { code: 'EPERM', message: 'profile remains locked' });
});

test('unrelated browser profile removal errors are reported without retry', async () => {
  let attempts = 0;
  const result = await cleanupEmergencyBrowserProfile({
    browser: Object.assign(createFakeBrowser(), { exitCode: 0 }),
    profile: path.join(os.tmpdir(), 'hms-emergency-browser-unrelated-mock'),
    removeProfile() {
      attempts += 1;
      const error = new Error('invalid cleanup target');
      error.code = 'EINVAL';
      throw error;
    },
    sleep: async () => {},
  });

  assert.equal(attempts, 1);
  assert.equal(result.removalAttempts, 1);
  assert.equal(result.completed, false);
  assert.equal(result.removed, false);
  assert.equal(result.error.code, 'EINVAL');
});

test('final diagnostic JSON retains browser, shutdown, and cleanup details while redacting credentials', () => {
  const result = buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks: [
      { name: 'browser direct /emergency verification', status: 'BROWSER_ENVIRONMENT_BLOCKED', detail: 'Page.navigate timed out; navigation may have started.' },
      { name: 'authenticated API authorization', status: 'FAIL', detail: 'HTTP 500' },
      { name: 'headless browser process and profile cleanup', status: 'FAIL', detail: 'EPERM; profile preserved.' },
      { name: 'isolated Next server shutdown', status: 'FAIL', detail: 'fallback termination was invoked' },
    ],
    browserDiagnostics: {
      navigation: {
        commandSent: true,
        acknowledged: false,
        outcome: 'cdp-timeout',
        error: { name: 'Error', message: 'Browser DevTools command timed out: Page.navigate.' },
      },
      process: { exitConfirmed: true, exitCode: null, exitSignal: 'SIGTERM' },
      profile: {
        path: 'C:\\Temp\\hms-emergency-browser-run',
        cleanup: { completed: false, removed: false, removalAttempts: 4, error: { code: 'EPERM', message: 'profile busy' } },
      },
      accessToken: 'secret-jwt-value',
      provisioningUrl: 'postgresql://user:password@127.0.0.1:5433/postgres',
    },
    nextShutdownDiagnostics: {
      status: 'failed',
      diagnostics: {
        gracefulShutdownRequestedAt: '2026-10-25T10:00:00.000Z',
        shutdownAcknowledged: false,
        shutdownAcknowledgedAt: null,
        shutdownError: 'worker cleanup reported an error',
        shutdownTimeoutExpired: true,
        terminationFallbackInvoked: true,
        terminationFallbackError: null,
        childExitConfirmed: true,
        childExitCode: null,
        childExitSignal: 'SIGTERM',
        pendingCleanupStep: 'next-app-close',
      },
    },
    cleanupDiagnostics: {
      nextServer: { status: 'failed' },
      postgresPool: { status: 'completed' },
      jwksServer: { status: 'completed' },
    },
    disposableDatabaseCleanup: {
      status: 'confirmed',
      cleaned: true,
      database: 'hms_migration_runner_test_example',
      runId: 'example-run-id',
    },
  });
  const serialized = JSON.stringify(result);
  const parsed = JSON.parse(serialized);

  assert.equal(parsed.browserDiagnostics.navigation.outcome, 'cdp-timeout');
  assert.match(parsed.browserDiagnostics.navigation.error.message, /Page\.navigate/);
  assert.equal(parsed.browserDiagnostics.process.exitSignal, 'SIGTERM');
  assert.equal(parsed.browserDiagnostics.profile.cleanup.removalAttempts, 4);
  assert.equal(parsed.browserDiagnostics.profile.cleanup.error.code, 'EPERM');
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.gracefulShutdownRequestedAt, '2026-10-25T10:00:00.000Z');
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.shutdownAcknowledged, false);
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.shutdownError, 'worker cleanup reported an error');
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.shutdownTimeoutExpired, true);
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.terminationFallbackInvoked, true);
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.childExitConfirmed, true);
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.childExitCode, null);
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.childExitSignal, 'SIGTERM');
  assert.equal(parsed.nextShutdownDiagnostics.diagnostics.pendingCleanupStep, 'next-app-close');
  assert.equal(parsed.disposableDatabaseCleanup.cleaned, true);
  assert.equal(parsed.cleanupDiagnostics.postgresPool.status, 'completed');
  assert.equal(parsed.cleanupDiagnostics.jwksServer.status, 'completed');
  assert.equal(parsed.failures.some((check) => check.name === 'authenticated API authorization'), true);
  assert.equal(parsed.blocked.some((check) => check.name === 'browser direct /emergency verification'), true);
  assert.doesNotMatch(serialized, /secret-jwt-value|postgresql:\/\/user:password|password@/i);
});

test('acknowledged navigation followed by workspace timeout records one failure, propagates, and still cleans up', async () => {
  const checks = [];
  const originalError = new Error('Browser timed out waiting for the authenticated Emergency workspace and clinical history.');
  let navigationAcknowledged = false;
  let cleanupCompleted = false;
  let propagatedError;

  async function simulateBrowserVerification() {
    try {
      navigationAcknowledged = true;
      try {
        await Promise.reject(originalError);
      } catch (error) {
        const failure = recordEmergencyBrowserVerificationFailure(
          checks,
          `Authenticated Emergency workspace and clinical history did not appear after Page.navigate acknowledgement: ${error.message}`,
        );
        assert.equal(failure.check.status, 'FAIL');
        throw error;
      }
    } finally {
      cleanupCompleted = true;
      checks.push({ name: 'headless browser process and profile cleanup', status: 'PASS' });
    }
  }

  try {
    await simulateBrowserVerification();
  } catch (error) {
    propagatedError = error;
  }

  assert.equal(navigationAcknowledged, true, 'Page.navigate acknowledgement must be recorded independently');
  assert.strictEqual(propagatedError, originalError, 'the original page-verification error must reach the outer handler');
  assert.equal(cleanupCompleted, true, 'browser cleanup must still run in finally');
  assert.equal(checks.filter((check) => check.name === 'browser direct /emergency workspace').length, 1);
  assert.equal(checks.find((check) => check.name === 'browser direct /emergency workspace')?.status, 'FAIL');
  assert.equal(checks.some((check) => check.status === 'BROWSER_ENVIRONMENT_BLOCKED'), false);
  assert.equal(checks.some((check) => check.name === 'browser direct /emergency workspace' && check.status === 'PASS'), false);

  const duplicate = recordEmergencyBrowserVerificationFailure(checks, 'A second failure must not be added.');
  assert.equal(duplicate.recorded, false, 'an existing failed page verification must not be duplicated');
  assert.equal(checks.filter((check) => check.name === 'browser direct /emergency workspace').length, 1);

  const result = buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks,
    browserDiagnostics: { navigation: { commandSent: true, acknowledged: true, outcome: 'acknowledged' } },
    nextShutdownDiagnostics: { status: 'failed', diagnostics: { shutdownTimeoutExpired: true } },
    error: propagatedError.message,
  });
  assert.equal(result.checkCount, 2, 'the failed page verification and independent cleanup check are each counted once');
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].name, 'browser direct /emergency workspace');
  assert.match(result.failures[0].detail, /did not appear after Page\.navigate acknowledgement/);
  assert.match(result.failures[0].detail, /Browser timed out waiting/);
  assert.equal(result.passed, 1);
  assert.equal(result.checks.filter((check) => check.name === 'browser direct /emergency workspace').length, 1);
  assert.equal(result.browserDiagnostics.navigation.acknowledged, true);
  assert.equal(result.nextShutdownDiagnostics.status, 'failed', 'Next shutdown remains an independent diagnostic');
  assert.equal(result.error, originalError.message, 'the propagated error remains available in the outer summary');
});

test('Emergency browser render diagnostics report Boolean presence and missing fragments', () => {
  const fragments = ['Triage assessment', 'Triage history', 'finalized'];
  const expectedPresence = {
    'Triage assessment': true,
    'Triage history': true,
    finalized: true,
  };
  const exactCase = inspectEmergencyTriageRenderText(fragments.join(' — '));
  assert.deepEqual(exactCase, {
    fragmentPresence: {
      ...expectedPresence,
    },
    missingFragments: [],
  });

  const cssUppercaseHeading = inspectEmergencyTriageRenderText('TRIAGE ASSESSMENT — TRIAGE HISTORY — FINALIZED');
  assert.deepEqual(cssUppercaseHeading, {
    fragmentPresence: { ...expectedPresence },
    missingFragments: [],
  });

  for (const missing of fragments) {
    const result = inspectEmergencyTriageRenderText(fragments.filter((fragment) => fragment !== missing).join(' — '));
    assert.equal(result.fragmentPresence[missing], false);
    assert.deepEqual(result.missingFragments, [missing]);
    assert.ok(Object.values(result.fragmentPresence).every((value) => typeof value === 'boolean'));
  }

  const multipleMissing = inspectEmergencyTriageRenderText('TRIAGE HISTORY');
  assert.deepEqual(multipleMissing.missingFragments, ['Triage assessment', 'finalized']);
  assert.deepEqual(multipleMissing.fragmentPresence, {
    'Triage assessment': false,
    'Triage history': true,
    finalized: false,
  });
  const nonString = inspectEmergencyTriageRenderText(null);
  assert.deepEqual(nonString.fragmentPresence, {
    'Triage assessment': false,
    'Triage history': false,
    finalized: false,
  });
  assert.deepEqual(nonString.missingFragments, fragments);

  const dispositionFragments = ['Disposition', 'Request disposition'];
  const dispositionPresence = { 'Disposition': true, 'Request disposition': true };
  const expectedCaseDisposition = inspectEmergencyDispositionRenderText('Disposition\nRequest disposition');
  assert.deepEqual(expectedCaseDisposition, {
    fragmentPresence: { ...dispositionPresence },
    missingFragments: [],
  });

  const uppercaseDispositionHeading = inspectEmergencyDispositionRenderText('DISPOSITION\nRequest disposition');
  assert.deepEqual(uppercaseDispositionHeading, {
    fragmentPresence: { ...dispositionPresence },
    missingFragments: [],
  });

  const headingMissing = inspectEmergencyDispositionRenderText('Request disposition');
  assert.deepEqual(headingMissing.fragmentPresence, { 'Disposition': false, 'Request disposition': true });
  assert.deepEqual(headingMissing.missingFragments, ['Disposition']);

  const actionMissing = inspectEmergencyDispositionRenderText('DISPOSITION');
  assert.deepEqual(actionMissing.fragmentPresence, { 'Disposition': true, 'Request disposition': false });
  assert.deepEqual(actionMissing.missingFragments, ['Request disposition']);

  const bothMissing = inspectEmergencyDispositionRenderText('');
  assert.deepEqual(bothMissing.fragmentPresence, { 'Disposition': false, 'Request disposition': false });
  assert.deepEqual(bothMissing.missingFragments, dispositionFragments);

  const nonStringDisposition = inspectEmergencyDispositionRenderText(null);
  assert.deepEqual(nonStringDisposition.fragmentPresence, { 'Disposition': false, 'Request disposition': false });
  assert.deepEqual(nonStringDisposition.missingFragments, dispositionFragments);

  const readOnlyPermissionMessage = 'Your role does not have permission to create triage assessments.';
  const allReadOnlyPredicatesPass = inspectEmergencyReadOnlyPermissionsText(
    `Active emergency queue\n${readOnlyPermissionMessage}`,
  );
  assert.deepEqual(allReadOnlyPredicatesPass, {
    fragmentPresence: {
      'Active emergency queue': true,
      'read-only permission message': true,
      'Register an arrival': false,
      'Request disposition': false,
    },
    predicateResults: {
      queueTextPresent: true,
      readOnlyPermissionMessagePresent: true,
      registerArrivalAbsent: true,
      requestDispositionAbsent: true,
    },
    failedPredicates: [],
  });

  const individualReadOnlyFailures = [
    ['queueTextPresent', `${readOnlyPermissionMessage}`],
    ['readOnlyPermissionMessagePresent', 'Active emergency queue'],
    ['registerArrivalAbsent', `Active emergency queue\n${readOnlyPermissionMessage}\nRegister an arrival`],
    ['requestDispositionAbsent', `Active emergency queue\n${readOnlyPermissionMessage}\nRequest disposition`],
  ];
  for (const [failedPredicate, text] of individualReadOnlyFailures) {
    const result = inspectEmergencyReadOnlyPermissionsText(text);
    assert.deepEqual(result.failedPredicates, [failedPredicate]);
    assert.equal(result.predicateResults[failedPredicate], false);
    assert.equal(Object.values(result.predicateResults).every(Boolean), false);
  }

  const multipleReadOnlyFailures = inspectEmergencyReadOnlyPermissionsText(
    'Register an arrival\nRequest disposition',
  );
  assert.deepEqual(multipleReadOnlyFailures.failedPredicates, [
    'queueTextPresent',
    'readOnlyPermissionMessagePresent',
    'registerArrivalAbsent',
    'requestDispositionAbsent',
  ]);
  assert.equal(Object.values(multipleReadOnlyFailures.predicateResults).every(Boolean), false);

  const nonStringReadOnlyText = inspectEmergencyReadOnlyPermissionsText(null);
  assert.deepEqual(nonStringReadOnlyText.fragmentPresence, {
    'Active emergency queue': false,
    'read-only permission message': false,
    'Register an arrival': false,
    'Request disposition': false,
  });
  assert.deepEqual(nonStringReadOnlyText.predicateResults, {
    queueTextPresent: false,
    readOnlyPermissionMessagePresent: false,
    registerArrivalAbsent: true,
    requestDispositionAbsent: true,
  });
  assert.deepEqual(nonStringReadOnlyText.failedPredicates, [
    'queueTextPresent',
    'readOnlyPermissionMessagePresent',
  ]);
});

test('Bearer credentials are redacted with zero, one, or two padding characters in nested diagnostics', () => {
  const tokens = [
    'abc.def_xyz-123',
    'abc.def_xyz-123=',
    'abc.def_xyz-123==',
  ];
  const result = buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks: [
      { name: 'browser verification', status: 'FAIL', detail: `CDP error response included Bearer ${tokens[0]}` },
      { name: 'API verification', status: 'FAIL', detail: `request failed: Bearer ${tokens[1]}` },
    ],
    browserDiagnostics: { error: { message: `Browser error: Bearer ${tokens[2]}` } },
    error: `Integration failure after response: Bearer ${tokens[0]}`,
  });
  const serialized = JSON.stringify(result);

  for (const token of tokens) assert.equal(serialized.includes(token), false, `serialized diagnostics must not contain ${token}`);
  assert.match(serialized, /Bearer \[redacted\]/);
});

test('final diagnostic JSON handles absent optional diagnostics and keeps navigation blocks separate from API failures', () => {
  const result = buildEmergencyDiagnosticResult({
    checks: [
      { name: 'browser direct /emergency verification', status: 'BROWSER_ENVIRONMENT_BLOCKED', detail: 'Page.navigate timed out; navigation may have started.' },
      { name: 'Emergency API response', status: 'FAIL', detail: 'HTTP 500' },
    ],
    browserDiagnostics: { navigation: { outcome: 'cdp-timeout' } },
  });
  const parsed = JSON.parse(JSON.stringify(result));

  assert.equal(parsed.status, 'FAIL');
  assert.equal(parsed.browserDiagnostics.navigation.outcome, 'cdp-timeout');
  assert.equal(parsed.failures[0].name, 'Emergency API response');
  assert.equal(parsed.blocked[0].name, 'browser direct /emergency verification');
  assert.equal(parsed.nextShutdownDiagnostics, null);
  assert.equal(parsed.cleanupDiagnostics, null);
  assert.equal(parsed.disposableDatabaseCleanup, null);
});

test('final diagnostics retain cleanup failures and subsequent cleanup receipts', () => {
  const parsed = JSON.parse(JSON.stringify(buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks: [{ name: 'browser process and profile cleanup', status: 'FAIL', detail: 'profile preserved' }],
    cleanupDiagnostics: {
      nextServer: { status: 'failed', diagnostics: { shutdownTimeoutExpired: true, terminationFallbackInvoked: true } },
      postgresPool: { status: 'completed' },
      jwksServer: { status: 'completed' },
    },
    disposableDatabaseCleanup: { status: 'confirmed', cleaned: true, database: 'hms_migration_runner_test_exact' },
  })));

  assert.equal(parsed.failures.length, 1);
  assert.equal(parsed.cleanupDiagnostics.postgresPool.status, 'completed');
  assert.equal(parsed.cleanupDiagnostics.jwksServer.status, 'completed');
  assert.equal(parsed.disposableDatabaseCleanup.database, 'hms_migration_runner_test_exact');
  assert.equal(parsed.disposableDatabaseCleanup.cleaned, true);
});

test('unauthenticated response diagnostics preserve JSON 404 and bounded non-JSON details', () => {
  const json404 = describeEmergencyApiResponse({
    status: 404,
    contentType: 'application/json; charset=utf-8',
    body: { success: false, error: { code: 'NotFoundError', message: 'Route not found. Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signatureValue123456' } },
    bodyText: '{"success":false,"error":{"code":"NotFoundError","message":"Route not found."}}',
  });
  assert.match(json404, /^HTTP 404;/);
  assert.match(json404, /Content-Type=application\/json/);
  assert.match(json404, /NotFoundError/);
  assert.match(json404, /Route not found/);
  assert.doesNotMatch(json404, /eyJhbGciOiJIUzI1NiJ9/);

  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signatureValue123456';
  const html404 = describeEmergencyApiResponse({
    status: 404,
    contentType: 'text/html; charset=utf-8',
    body: null,
    bodyText: `<html><body>Bearer ${token} ${'x'.repeat(600)}</body></html>`,
    jsonParseError: true,
  });
  assert.match(html404, /^HTTP 404;/);
  assert.match(html404, /Content-Type=text\/html/);
  assert.match(html404, /JSON parse failed; body preview=/);
  assert.ok(html404.length < 750, 'body preview must remain bounded');
  assert.doesNotMatch(html404, new RegExp(token.replaceAll('.', '\\.'), 'i'));

  assert.equal(Number(/^HTTP (\d+)/.exec(json404)?.[1]), 404, 'diagnostics must preserve the actual status and not turn the 404 into a pass');
});

test('unconfirmed browser termination preserves profile and still reaches parent and disposable cleanup', async () => {
  const state = { dropped: false };
  const browser = createFakeBrowser();
  const profile = path.join(os.tmpdir(), 'hms-emergency-browser-unconfirmed-mock');
  let terminateCalled = false;
  let removeAttempted = false;
  let parentNextShutdownAttempted = false;
  let cleanupCheck;
  const provisioningUrl = 'postgresql://mock:mock@127.0.0.1:5433/postgres?sslmode=disable';

  const replay = await withDisposablePostgres({
    provisioningUrl,
    ClientType: createFakePostgresClientType(state),
    action: async () => {
      try {
        const cleanup = await cleanupEmergencyBrowserProfile({
          browser,
          socket: { readyState: 1, close() {} },
          async closeBrowser() {},
          profile,
          gracefulTimeoutMs: 1,
          terminationTimeoutMs: 1,
          terminate() { terminateCalled = true; },
          removeProfile() { removeAttempted = true; },
        });
        cleanupCheck = { status: cleanup.completed ? 'PASS' : 'FAIL', detail: cleanup.detail };
      } finally {
        parentNextShutdownAttempted = true;
      }
    },
  });

  assert.equal(cleanupCheck.status, 'FAIL');
  assert.match(cleanupCheck.detail, /process exit was not confirmed; profile preserved/);
  assert.equal(terminateCalled, true, 'fallback termination must follow the graceful timeout');
  assert.equal(removeAttempted, false, 'profile removal must not run without confirmed process exit');
  assert.equal(browser.exitCode, null);
  assert.equal(parentNextShutdownAttempted, true, 'parent shutdown path must remain reachable');
  assert.equal(replay.cleaned, true, 'disposable database cleanup must complete after browser cleanup failure reporting');
  assert.equal(state.dropped, true);
});

test('Next child startup exit reaches parent finally and disposable helper drops only its marked run database', async () => {
  const state = { dropped: false };
  const child = createFakeChild();
  let parentCleanupAttempted = false;
  let provisioningUrlWasPassedToChild;
  let startupSnapshot;
  const forkChild = (_entry, _args, options) => {
    provisioningUrlWasPassedToChild = Object.hasOwn(options.env, 'HMS_MIGRATION_TEST_PROVISIONING_URL');
    queueMicrotask(() => {
      child.emit('message', {
        type: 'diagnostic',
        diagnostics: {
          workerScript: 'D:\\hms\\tests\\helpers\\emergency-triage-next-process.cjs',
          workingDirectory: 'D:\\hms',
          intendedDistDir: '.next-emergency-local-verification',
          configLoaderExport: 'next/dist/server/config.default',
          originalProjectDistDir: '.next',
          projectResolvedDistDirRoot: '.next',
          resolvedDistDirRoot: '.next-emergency-local-verification',
          resolvedDevDistDir: path.join('.next-emergency-local-verification', 'dev'),
          lockDistDirEnabled: true,
          expectedLockPath: path.join('D:\\hms', '.next-emergency-local-verification', 'dev', 'lock'),
        },
      });
      child.stderr.write([
        'Another next dev server is already running.',
        '- Local: http://localhost:3000',
        '- PID: 6040',
        '- Dir: D:\\hms',
        '- Log: .next\\dev\\logs\\next-development.log',
      ].join('\n'));
      child.emit('exit', 1, null);
      child.emit('close', 1, null);
    });
    return child;
  };
  const provisioningUrl = 'postgresql://mock:mock@127.0.0.1:5433/postgres?sslmode=disable';

  let startupFailure;
  await assert.rejects(
    withDisposablePostgres({
      provisioningUrl,
      ClientType: createFakePostgresClientType(state),
      action: async () => {
        const nextProcess = createEmergencyNextProcess({
          env: {
            DATABASE_URL: 'postgresql://mock:mock@127.0.0.1:5433/hms_migration_runner_test_mock',
            HMS_DISPOSABLE_POSTGRES_TARGET: 'hms_migration_runner_test_mock',
            HMS_MIGRATION_TEST_PROVISIONING_URL: provisioningUrl,
          },
          forkChild,
          startupTimeoutMs: 1000,
        });
        try {
          await nextProcess.start();
        } finally {
          parentCleanupAttempted = true;
          startupSnapshot = await nextProcess.stop();
        }
      },
    }),
    (error) => {
      startupFailure = error;
      return /Emergency Next child exited before readiness/.test(error.message);
    },
  );

  assert.match(startupFailure.message, /workerScript=D:\\hms\\tests\\helpers\\emergency-triage-next-process\.cjs/);
  assert.match(startupFailure.message, /intendedDistDir=\.next-emergency-local-verification/);
  assert.match(startupFailure.message, /configLoaderExport=next\/dist\/server\/config\.default/);
  assert.match(startupFailure.message, /originalProjectDistDir=\.next/);
  assert.match(startupFailure.message, /resolvedDevDistDir=\.next-emergency-local-verification\\dev/);
  assert.match(startupFailure.message, /expectedLockPath=D:\\hms\\\.next-emergency-local-verification\\dev\\lock/);
  assert.match(startupFailure.message, /nextLockConflict=.*PID: 6040.*Log: \.next\\dev\\logs\\next-development\.log/);
  assert.equal(startupSnapshot.readyAcknowledged, false);
  assert.deepEqual(startupSnapshot.startupFailureDiagnostics, {
    errorName: null,
    errorCode: null,
    sourceCategory: 'unknown',
    resourceCategory: 'unknown',
    phase: 'startup',
    childExitCode: 1,
    childExitSignal: null,
    readyAcknowledged: false,
  });
  assert.equal(startupSnapshot.startupErrorMessageReceived, false, 'a pre-readiness exit alone is not an IPC startup exception');
  assert.equal(startupSnapshot.startupFailureSummaryStatus, 'unavailable');
  assert.doesNotMatch(JSON.stringify(startupSnapshot.startupFailureDiagnostics), /D:\\hms|next-development\.log|another next dev server/i);
  assert.equal(provisioningUrlWasPassedToChild, false, 'Next child must not receive provisioning credentials');
  assert.equal(parentCleanupAttempted, true, 'startup failure must return control to the parent callback finally');
  assert.equal(state.dropped, true, 'helper must finish ownership-checked cleanup after the callback rejects');
  assert.equal(state.droppedName, state.targetName, 'cleanup must drop only the helper-generated run database');
  assert.equal(
    state.comment,
    'hms-disposable-run:' + state.targetName.slice('hms_migration_runner_test_'.length).replaceAll('_', '-'),
    'the dropped target must carry its matching run ownership marker',
  );

  const structuredChild = createFakeChild();
  const privateStartupError = Object.assign(
    new Error("Cannot find module 'C:\\private\\patient-data\\secret-module.js' token=private-token"),
    { code: 'ERR_MODULE_NOT_FOUND' },
  );
  const safeStartupSummary = createStartupFailureSummary(privateStartupError);
  assert.deepEqual(safeStartupSummary, {
    errorName: 'Error',
    errorCode: 'ERR_MODULE_NOT_FOUND',
    sourceCategory: 'module-resolver',
    resourceCategory: 'missing-module',
    phase: 'startup',
    childExitCode: null,
    childExitSignal: null,
    readyAcknowledged: false,
  });
  assert.doesNotMatch(JSON.stringify(safeStartupSummary), /secret-module|patient-data|private-token|Cannot find module/i);
  const safeGeneratedFileSummary = createStartupFailureSummary(Object.assign(
    new Error("ENOENT: no such file or directory, open 'C:\\private\\.next-emergency-local-verification\\dev\\routes.d.ts'"),
    { code: 'ENOENT' },
  ));
  assert.equal(safeGeneratedFileSummary.resourceCategory, 'missing-generated-file');
  assert.doesNotMatch(JSON.stringify(safeGeneratedFileSummary), /C:\\private|routes\.d\.ts|no such file/i);
  const structuredProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => {
        for (let index = 0; index < 12; index += 1) {
          structuredChild.stderr.write(`Error: Cannot find module 'C:\\private\\patient-${index}\\secret.js' token=private-${index}\n`);
        }
        structuredChild.emit('message', {
          type: 'startup-error',
          message: "Cannot find module 'C:\\private\\patient-data\\secret-module.js' token=private-token",
          startupFailureDiagnostics: {
            ...safeStartupSummary,
            rawMessage: 'must-not-be-forwarded',
            path: 'C:\\private\\patient-data\\secret-module.js',
          },
        });
        structuredChild.emit('exit', 1, null);
        structuredChild.emit('close', 1, null);
      });
      return structuredChild;
    },
  });
  await assert.rejects(structuredProcess.start(), (error) => {
    return /Emergency Next child startup failed/.test(error.message);
  });
  const structuredSnapshot = await structuredProcess.stop();
  assert.equal(structuredSnapshot.readyAcknowledged, false);
  assert.equal(structuredSnapshot.startupErrorMessageReceived, true);
  assert.equal(structuredSnapshot.startupFailureSummaryStatus, 'missing-or-malformed', 'unexpected summary properties invalidate the supplied shape');
  assert.deepEqual(structuredSnapshot.startupFailureDiagnostics, {
    errorName: null,
    errorCode: null,
    sourceCategory: 'unknown',
    resourceCategory: 'unknown',
    phase: 'startup',
    childExitCode: 1,
    childExitSignal: null,
    readyAcknowledged: false,
  });
  assert.equal(structuredSnapshot.childExitCode, 1);
  assert.doesNotMatch(JSON.stringify(structuredSnapshot), /secret-module|patient-data|private-token|must-not-be-forwarded|rawMessage|"path"/i);
  const boundedOutput = normalizeEmergencyNextOutputDiagnostics(structuredSnapshot.nextServerOutputDiagnostics);
  assert.ok(boundedOutput);
  assert.ok(boundedOutput.events.length <= 8);
  assert.equal(boundedOutput.eventCount, boundedOutput.events.length);
  assert.ok(boundedOutput.truncated);
  assert.doesNotMatch(JSON.stringify(boundedOutput), /C:\\private|patient-|secret\.js|token=private|Cannot find module/i);
  assert.ok(JSON.stringify(boundedOutput).length <= 2400);

  const malformedStartupChild = createFakeChild();
  const malformedStartupProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => {
        malformedStartupChild.emit('message', {
          type: 'startup-error',
          message: 'synthetic private message path=C:\\private\\patient.json',
          startupFailureDiagnostics: {
            errorName: 'PrivateErrorName', errorCode: 'C:\\private\\secret',
            sourceCategory: 'secret-source', resourceCategory: 'private-resource',
            phase: 'startup', childExitCode: '1', childExitSignal: null,
            readyAcknowledged: false, rawLine: 'token=must-not-survive C:\\private',
          },
        });
        malformedStartupChild.emit('exit', 1, null);
        malformedStartupChild.emit('close', 1, null);
      });
      return malformedStartupChild;
    },
  });
  await assert.rejects(malformedStartupProcess.start());
  const malformedStartupSnapshot = await malformedStartupProcess.stop();
  assert.equal(malformedStartupSnapshot.startupErrorMessageReceived, true);
  assert.equal(malformedStartupSnapshot.startupFailureSummaryStatus, 'missing-or-malformed');
  assert.deepEqual(malformedStartupSnapshot.startupFailureDiagnostics, {
    errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
    phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
  });
  assert.doesNotMatch(JSON.stringify(malformedStartupSnapshot), /PrivateErrorName|secret-source|private-resource|rawLine|must-not-survive|C:\\private/i);

  const lateChild = createFakeChild();
  const lateProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => {
        lateChild.emit('exit', 1, 'SIGTERM');
        lateChild.emit('close', 1, 'SIGTERM');
      });
      return lateChild;
    },
  });
  let genericExitError;
  await assert.rejects(lateProcess.start(), (error) => {
    genericExitError = error;
    return /Emergency Next child exited before readiness/.test(error.message);
  });
  lateChild.emit('message', {
    type: 'startup-error',
    message: "ENOENT: no such file or directory, open 'C:\\private\\fixtures\\secret.json'",
    startupFailureDiagnostics: {
      errorName: 'Error',
      errorCode: 'ENOENT',
      sourceCategory: 'filesystem',
      resourceCategory: 'unknown',
      phase: 'startup',
      childExitCode: null,
      childExitSignal: null,
      readyAcknowledged: false,
    },
  });
  const lateSnapshot = await lateProcess.stop();
  assert.match(genericExitError.message, /exited before readiness/);
  assert.equal(lateSnapshot.readyAcknowledged, false);
  assert.equal(lateSnapshot.startupErrorMessageReceived, true);
  assert.equal(lateSnapshot.startupFailureSummaryStatus, 'valid', 'late IPC still records summary validation status');
  assert.deepEqual(lateSnapshot.startupFailureDiagnostics, {
    errorName: 'Error',
    errorCode: 'ENOENT',
    sourceCategory: 'filesystem',
    resourceCategory: 'unknown',
    phase: 'startup',
    childExitCode: 1,
    childExitSignal: 'SIGTERM',
    readyAcknowledged: false,
  });
  assert.doesNotMatch(JSON.stringify(lateSnapshot), /secret\.json|private\\fixtures|ENOENT: no such file/i);

  const unknownSummaryChild = createFakeChild();
  const unknownSummaryProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => {
        unknownSummaryChild.emit('message', {
          type: 'startup-error',
          message: 'synthetic startup failure',
          startupFailureDiagnostics: {
            errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
            phase: 'startup', childExitCode: null, childExitSignal: null, readyAcknowledged: false,
          },
        });
        unknownSummaryChild.emit('exit', 1, null);
        unknownSummaryChild.emit('close', 1, null);
      });
      return unknownSummaryChild;
    },
  });
  await assert.rejects(unknownSummaryProcess.start());
  const unknownSummarySnapshot = await unknownSummaryProcess.stop();
  assert.equal(unknownSummarySnapshot.startupFailureSummaryStatus, 'valid');
  assert.deepEqual(unknownSummarySnapshot.startupFailureDiagnostics, {
    errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
    phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
  });

  const absentSummaryChild = createFakeChild();
  const absentSummaryProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => {
        absentSummaryChild.emit('message', { type: 'startup-error', message: 'synthetic startup failure' });
        absentSummaryChild.emit('exit', 1, null);
        absentSummaryChild.emit('close', 1, null);
      });
      return absentSummaryChild;
    },
  });
  await assert.rejects(absentSummaryProcess.start());
  const absentSummarySnapshot = await absentSummaryProcess.stop();
  assert.equal(absentSummarySnapshot.startupErrorMessageReceived, true);
  assert.equal(absentSummarySnapshot.startupFailureSummaryStatus, 'missing-or-malformed');

  const classify = (overrides) => classifyEmergencyDiagnosticLifecycle({
    workerCreated: true,
    startupAttempted: true,
    ...overrides,
  });
  const lateStartupAfterTimeout = classify({
    startupRejected: true,
    readinessTimeoutObserved: true,
    snapshot: {
      startupErrorObserved: true,
      readyAcknowledged: false,
      childExitConfirmed: true,
      childExitCode: 0,
      childExitSignal: null,
      stdioCloseWaitStatus: 'confirmed',
    },
  });
  assert.equal(lateStartupAfterTimeout.outcome, 'startup-failed');
  assert.equal(lateStartupAfterTimeout.startupFailureObserved, true);
  assert.equal(lateStartupAfterTimeout.readinessFailureObserved, true);
  assert.equal(lateStartupAfterTimeout.readyAcknowledged, false);

  const readinessAndShutdownFailure = classify({
    startupRejected: true,
    readinessTimeoutObserved: true,
    stopRejected: true,
    snapshot: {
      readyAcknowledged: false,
      gracefulShutdownRequestedAt: 'synthetic-time',
      shutdownAcknowledged: false,
      shutdownTimeoutExpired: true,
      terminationFallbackInvoked: true,
      childExitConfirmed: true,
      childExitCode: 0,
      childExitSignal: null,
      stdioCloseWaitStatus: 'timed-out',
    },
  });
  assert.equal(readinessAndShutdownFailure.outcome, 'shutdown-failed');
  assert.equal(readinessAndShutdownFailure.readinessFailureObserved, true);
  assert.equal(readinessAndShutdownFailure.shutdownFailureObserved, true);
  assert.equal(readinessAndShutdownFailure.terminationFallbackInvoked, true);

  const noShutdownAcknowledgement = classify({
    snapshot: {
      readyAcknowledged: true,
      gracefulShutdownRequestedAt: 'synthetic-time',
      shutdownAcknowledged: false,
      childExitConfirmed: true,
      childExitCode: 0,
      childExitSignal: null,
      stdioCloseWaitStatus: 'confirmed',
    },
  });
  assert.equal(noShutdownAcknowledgement.outcome, 'shutdown-failed');
  assert.equal(noShutdownAcknowledgement.shutdownFailureObserved, true);

  const unexpectedExit = classify({
    startupRejected: true,
    snapshot: {
      readyAcknowledged: false,
      childExitConfirmed: true,
      childExitCode: 1,
      childExitSignal: null,
      stdioCloseWaitStatus: 'confirmed',
    },
  });
  assert.equal(unexpectedExit.outcome, 'worker-exit-failed');
  assert.equal(unexpectedExit.startupFailureObserved, true);
  assert.equal(unexpectedExit.workerExitFailureObserved, true);

  const completeShutdown = classify({
    startResolved: true,
    snapshot: {
      readyAcknowledged: true,
      gracefulShutdownRequestedAt: 'synthetic-time',
      shutdownAcknowledged: true,
      childExitConfirmed: true,
      childExitCode: 0,
      childExitSignal: null,
      stdioCloseWaitStatus: 'confirmed',
    },
  });
  assert.equal(completeShutdown.outcome, 'ready-and-stopped');
  assert.equal(completeShutdown.stage, 'complete');
  assert.equal(completeShutdown.readyAcknowledged, true);
  assert.equal(completeShutdown.workerStdioCloseWaitStatus, 'confirmed');
});

test('unexpected Next child exit after readiness is reported to the parent', async () => {
  const child = createFakeChild();
  let reportedExit;
  const nextProcess = createEmergencyNextProcess({
    env: { HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS: '1' },
    forkChild: (_script, _args, options) => {
      assert.equal(options.env.HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS, undefined);
      queueMicrotask(() => {
        child.emit('message', {
          type: 'ready',
          port: 43123,
          distDir: path.join('.next-emergency-local-verification', 'dev'),
        });
      });
      return child;
    },
    onUnexpectedExit(error) { reportedExit = error; },
  });

  const ready = await nextProcess.start();
  assert.equal(ready.base, 'http://127.0.0.1:43123');
  assert.equal(ready.diagnostics.resolvedDevDistDir, undefined, 'fake readiness omits optional worker diagnostics safely');
  child.emit('exit', 1, null);
  child.emit('close', 1, null);
  assert.match(reportedExit.message, /exited unexpectedly/);
  assert.throws(() => nextProcess.assertRunning(), /exited unexpectedly/);
  await nextProcess.stop();
});

test('Next child shutdown acknowledgment is captured with completed cleanup steps', async () => {
  const child = createFakeChild();
  const lifecycle = [];
  const watcherDiagnostics = {
    phase: 'shutdown-acknowledgement',
    capturedAt: '2026-10-28T17:00:00.000Z',
    ipcChannelConnected: true,
    httpServerListening: false,
    activeResourceTypeCounts: [{ type: 'FSEventWrap', count: 522 }],
    activeHandleTypeCounts: [{ type: 'FSWatcher', count: 522 }],
    activeRequestTypeCounts: [],
    upgradedSocketCountAvailable: false,
  };
  child.send = (message) => {
    if (message.type === 'shutdown') {
      queueMicrotask(() => {
        child.emit('message', {
          type: 'shutdown-progress',
          step: 'next-app-close',
          state: 'starting',
        });
        child.emit('message', {
          type: 'shutdown-progress',
          step: 'next-app-close',
          state: 'completed',
        });
        lifecycle.push('cleanup-complete');
        child.emit('message', { type: 'stopped', activeResourceDiagnostics: watcherDiagnostics });
        lifecycle.push('acknowledgement-delivered');
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
        lifecycle.push('child-exited');
      });
    }
    return true;
  };
  const nextProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => child.emit('message', {
        type: 'ready',
        port: 43125,
        distDir: path.join('.next-emergency-local-verification', 'dev'),
      }));
      return child;
    },
  });

  await nextProcess.start();
  child.stderr.write('⨯ TypeError: patient private-id token=secret-token\n    at render (C:\\private\\patient-profile.tsx:42:7)\n');
  const diagnostics = await nextProcess.stop();

  assert.ok(Date.parse(diagnostics.gracefulShutdownRequestedAt));
  assert.equal(diagnostics.shutdownAcknowledged, true);
  assert.ok(Date.parse(diagnostics.shutdownAcknowledgedAt));
  assert.equal(diagnostics.shutdownTimeoutExpired, false);
  assert.equal(diagnostics.terminationFallbackInvoked, false);
  assert.equal(diagnostics.childExitConfirmed, true);
  assert.equal(diagnostics.childExitCode, 0);
  assert.equal(diagnostics.childExitSignal, null);
  assert.equal(diagnostics.stdioCloseObserved, true);
  assert.ok(Date.parse(diagnostics.stdioClosedAt));
  assert.equal(diagnostics.stdioCloseWaitStatus, 'confirmed');
  assert.equal(diagnostics.pendingCleanupStep, null);
  assert.deepEqual(lifecycle, ['cleanup-complete', 'acknowledgement-delivered', 'child-exited']);
  assert.equal(diagnostics.activeResourceDiagnostics.activeResourceTypeCounts[0].count, 522);
  let clock = Date.parse('2026-11-02T18:00:00.000Z');
  const output = createEmergencyNextOutputDiagnostics({ now: () => clock++ });
  output.observe('stderr', '⨯ TypeError: patient private-id token=secret-token at PatientProfile (C:\\private\\patient-profile.tsx:12:4)\n');
  output.observe('stderr', '    at render (C:\\private\\next-dev-server.js:20:4)\n');
  output.setPhase('request');
  output.observe('stdout', 'Error: patient Jane Doe email=person@example.invalid\n');
  output.setPhase('shutdown');
  output.observe('stderr', 'Error: cleanup failed password=secret-value at close (C:\\private\\base-server.js:8:1)\n');
  for (let index = 0; index < 10; index += 1) output.observe('stderr', `Error: private-${index}\n`);
  const snapshot = output.snapshot();
  assert.equal(snapshot.available, true);
  assert.ok(snapshot.eventCount <= 8);
  assert.equal(snapshot.eventCount + snapshot.droppedEventCount, 13);
  assert.equal(snapshot.truncated, true);
  assert.ok(snapshot.events.some((event) => event.phase === 'shutdown'));
  assert.ok(snapshot.events.every((event) => event.phaseMeaning === 'worker-lifecycle'));
  assert.ok(snapshot.events.some((event) => event.category === 'shutdown-output'));
  assert.ok(JSON.stringify(snapshot).length <= 2400);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-id|secret-token|Jane Doe|person@example|secret-value|private-\d|C:\\\\private|password=/);
  assert.equal(diagnostics.nextServerOutputDiagnostics.eventCount, 1);
  assert.equal(diagnostics.nextServerOutputDiagnostics.events[0].phase, 'request');
  assert.equal(diagnostics.nextServerOutputDiagnostics.events[0].errorName, 'TypeError');
  assert.deepEqual(diagnostics.nextServerOutputDiagnostics.events[0].sourceLabels, ['patient-profile']);
  assert.doesNotMatch(JSON.stringify(diagnostics.nextServerOutputDiagnostics), /private-id|secret-token|C:\\\\private/);

  const classifyOutput = (line) => {
    const collector = createEmergencyNextOutputDiagnostics({ now: () => Date.parse('2026-11-03T10:00:00.000Z') });
    collector.observe('stderr', `${line}\n`);
    return collector.snapshot().events[0];
  };
  const labeledSource = classifyOutput('Error: TypeError private text at PatientProfile (C:\\private\\patient-profile.tsx:12:4)');
  assert.equal(labeledSource.category, 'runtime-output');
  assert.equal(labeledSource.classificationBasis, 'bounded-output-pattern');
  assert.equal(labeledSource.sourceCategory, 'unknown');
  assert.deepEqual(labeledSource.sourceLabels, ['patient-profile']);
  assert.equal(labeledSource.resourceCategory, 'unknown');
  const missingModule = classifyOutput("Module not found: Can't resolve 'synthetic-module'");
  assert.equal(missingModule.sourceCategory, 'module-resolver');
  assert.equal(missingModule.resourceCategory, 'missing-module');
  assert.equal(missingModule.category, 'module-resolution-output');
  const missingGeneratedFile = classifyOutput("Error: ENOENT: no such file or directory, open 'C:\\private\\.next-emergency-fixture\\dev\\types\\routes.d.ts'");
  assert.equal(missingGeneratedFile.sourceCategory, 'filesystem');
  assert.equal(missingGeneratedFile.resourceCategory, 'missing-generated-file');
  const missingDirectory = classifyOutput("Error: ENOENT: no such file or directory, scandir 'C:\\private\\synthetic-dir'");
  assert.equal(missingDirectory.resourceCategory, 'missing-directory');
  const nextCompiler = classifyOutput('Error: Next.js compiler compilation failed');
  assert.equal(nextCompiler.sourceCategory, 'next-compiler');
  assert.equal(nextCompiler.category, 'compiler-output');
  const workerOutput = classifyOutput('Error: worker process failed');
  assert.equal(workerOutput.sourceCategory, 'worker');
  const ambiguousEnoent = classifyOutput('Error: ENOENT: resource unavailable');
  assert.equal(ambiguousEnoent.errorCode, 'ENOENT');
  assert.equal(ambiguousEnoent.resourceCategory, 'unknown');
  const unknownSource = classifyOutput('Error: synthetic failure in C:\\private\\opaque-source.ts');
  assert.equal(unknownSource.sourceCategory, 'unknown');
  assert.deepEqual(unknownSource.sourceLabels, []);

  const correlationClock = Date.parse('2026-11-03T10:01:00.000Z');
  const correlationOutput = createEmergencyNextOutputDiagnostics({ now: () => correlationClock });
  correlationOutput.setPhase('request');
  correlationOutput.observe('stderr', 'Error: synthetic request diagnostic\n');
  const observedAt = correlationOutput.snapshot().events[0].observedAt;
  const interval = (start, end) => ({
    available: true,
    requestObservation: 'observed',
    events: [{ requestReceivedAt: new Date(start).toISOString(), responseFinishedAt: new Date(end).toISOString(), responseClosedAt: null }],
    droppedEventCount: 0,
    truncated: false,
  });
  const eventTime = Date.parse(observedAt);
  assert.equal(correlationOutput.snapshot({
    patientProfileHttpDiagnostics: interval(eventTime - 10, eventTime + 10),
  }).events[0].requestCorrelation, 'temporal-overlap');
  assert.equal(correlationOutput.snapshot({
    patientProfileHttpDiagnostics: interval(eventTime + 100, eventTime + 200),
  }).events[0].requestCorrelation, 'no-overlap');
  assert.equal(correlationOutput.snapshot({
    patientProfileHttpDiagnostics: {
      available: true,
      requestObservation: 'observed',
      events: [{ requestReceivedAt: new Date(eventTime - 10).toISOString(), responseFinishedAt: null, responseClosedAt: null }],
      droppedEventCount: 0,
      truncated: false,
    },
  }).events[0].requestCorrelation, 'unknown');
  assert.equal(correlationOutput.snapshot().events[0].requestCorrelation, 'unknown');
  assert.equal(correlationOutput.snapshot({
    patientProfileHttpDiagnostics: interval(eventTime - 10, eventTime + 10),
  }).events[0].phase, 'request');
  assert.equal(correlationOutput.snapshot().events[0].phaseMeaning, 'worker-lifecycle');
  const sensitiveOutput = JSON.stringify([
    labeledSource, missingModule, missingGeneratedFile, missingDirectory, nextCompiler, workerOutput, ambiguousEnoent, unknownSource,
  ]);
  assert.doesNotMatch(sensitiveOutput, /synthetic-module|synthetic-dir|opaque-source|C:\\\\private|routes\.d\.ts|no such file|private text/i);
});

test('worker exits successfully only after cleanup and shutdown acknowledgement delivery', async () => {
  const order = [];
  const messages = [];
  const watcherDiagnostics = {
    phase: 'shutdown-acknowledgement',
    ipcChannelConnected: true,
    httpServerListening: false,
    activeResourceTypeCounts: [{ type: 'FSEventWrap', count: 522 }],
  };
  await finishWorkerShutdown({
    async shutdown() { order.push('cleanup-complete'); },
    captureDiagnostics() { order.push('snapshot-captured'); return watcherDiagnostics; },
    captureAdditionalDiagnostics() {
      return {
        patientProfileHttpDiagnostics: { requestObservation: 'not-observed' },
        patientProfileRequestErrors: {
          available: true,
          eventCount: 0,
          events: [],
          droppedEventCount: 0,
          truncated: false,
        },
      };
    },
    async sendMessage(message) { messages.push(message); order.push(`${message.type}-delivered`); return true; },
    disconnect() { order.push('ipc-disconnected'); },
    exit(code) { order.push(`exit-${code}`); },
  });

  assert.deepEqual(order, ['cleanup-complete', 'snapshot-captured', 'stopped-delivered', 'ipc-disconnected', 'exit-0']);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'stopped');
  assert.equal(messages[0].activeResourceDiagnostics.activeResourceTypeCounts[0].count, 522);
  assert.deepEqual(messages[0].additionalDiagnostics, {
    patientProfileHttpDiagnostics: { requestObservation: 'not-observed' },
    patientProfileRequestErrors: {
      available: true,
      eventCount: 0,
      events: [],
      droppedEventCount: 0,
      truncated: false,
    },
  });
});

test('duplicate shutdown messages run cleanup once and deliver one acknowledgement', async () => {
  const order = [];
  const messages = [];
  let cleanupCount = 0;
  const handleMessage = createWorkerShutdownHandler({
    async shutdown() { cleanupCount += 1; order.push('cleanup-complete'); },
    captureDiagnostics() { return { phase: 'shutdown-acknowledgement' }; },
    async sendMessage(message) { messages.push(message); return true; },
    disconnect() { order.push('ipc-disconnected'); },
    exit(code) { order.push(`exit-${code}`); },
  });

  await Promise.all([
    handleMessage({ type: 'shutdown' }),
    handleMessage({ type: 'shutdown' }),
  ]);
  handleMessage({ type: 'unrelated' });

  assert.equal(cleanupCount, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'stopped');
  assert.deepEqual(order, ['cleanup-complete', 'ipc-disconnected', 'exit-0']);
});

test('failed IPC delivery of stopped acknowledgement cannot produce a successful exit', async () => {
  const messages = [];
  const exits = [];
  let cleanupCount = 0;
  await finishWorkerShutdown({
    async shutdown() { cleanupCount += 1; },
    captureDiagnostics() { return {}; },
    async sendMessage(message) {
      messages.push(message);
      return message.type === 'shutdown-error';
    },
    disconnect() {},
    exit(code) { exits.push(code); },
  });

  assert.equal(cleanupCount, 1);
  assert.deepEqual(messages.map((message) => message.type), ['stopped', 'shutdown-error']);
  assert.match(messages[1].message, /acknowledgement could not be delivered/);
  assert.deepEqual(exits, [1]);
});

test('worker reports cleanup failure and exits unsuccessfully without a stopped acknowledgement', async () => {
  const order = [];
  const messages = [];
  const priorPool = global.pgPool;
  global.pgPool = { async end() { order.push('pool-close'); } };
  try {
    await finishWorkerShutdown({
      shutdown: () => closeWorkerResources({
        app: { async close() { order.push('app-close'); throw new Error('simulated app cleanup failure'); } },
        async onStep(step) { order.push(`${step.step}-${step.state}`); },
      }),
      captureDiagnostics() { order.push('snapshot-captured'); return {}; },
      async sendMessage(message) { messages.push(message); order.push(`${message.type}-delivered`); return true; },
      disconnect() { order.push('ipc-disconnected'); },
      exit(code) { order.push(`exit-${code}`); },
    });
  } finally {
    if (priorPool === undefined) delete global.pgPool;
    else global.pgPool = priorPool;
  }

  assert.ok(order.indexOf('pool-close') < order.indexOf('shutdown-error-delivered'));
  assert.equal(messages.some((message) => message.type === 'stopped'), false);
  assert.equal(messages[0].type, 'shutdown-error');
  assert.match(messages[0].message, /simulated app cleanup failure/);
  assert.equal(order.at(-2), 'ipc-disconnected');
  assert.equal(order.at(-1), 'exit-1');
});

test('parent rejects a zero-code child exit without a shutdown acknowledgement', async () => {
  const child = createFakeChild();
  child.send = (message) => {
    if (message.type === 'shutdown') queueMicrotask(() => {
      child.emit('exit', 0, null);
      child.emit('close', 0, null);
    });
    return true;
  };
  const nextProcess = createEmergencyNextProcess({
    env: {},
    shutdownTimeoutMs: 5,
    forkChild: () => {
      queueMicrotask(() => child.emit('message', {
        type: 'ready',
        port: 43127,
        distDir: path.join('.next-emergency-local-verification', 'dev'),
      }));
      return child;
    },
  });
  await nextProcess.start();
  let failure;
  try { await nextProcess.stop(); } catch (error) { failure = error; }
  assert.ok(failure);
  assert.equal(failure.shutdownDiagnostics.shutdownAcknowledged, false);
  assert.equal(failure.shutdownDiagnostics.childExitCode, 0);
  assert.equal(failure.shutdownDiagnostics.terminationFallbackInvoked, false);
  assert.match(failure.message, /acknowledged shutdown/);
});

test('acknowledged Next shutdown records lingering active resources before timeout fallback', async () => {
  const child = createFakeChild();
  let fallbackInvoked = false;
  child.send = (message) => {
    if (message.type === 'shutdown') {
      queueMicrotask(() => {
        for (const step of ['http-server-close', 'next-app-close', 'pg-pool-close']) {
          child.emit('message', { type: 'shutdown-progress', step, state: 'starting' });
          child.emit('message', { type: 'shutdown-progress', step, state: 'completed' });
        }
        child.emit('message', {
          type: 'stopped',
          activeResourceDiagnostics: {
            capturedAt: '2026-10-25T19:16:08.721Z',
            ipcChannelConnected: true,
            httpServerListening: false,
            activeResourceTypeCounts: [{ type: 'Pipe', count: 1 }, { type: 'Timeout', count: 1 }],
            activeHandleTypeCounts: [{ type: 'Socket', count: 2 }],
            // Optional request counts are intentionally absent.
            connectionUrl: 'postgresql://user:password@127.0.0.1:5433/private',
            token: 'sensitive-token-value',
          },
        });
      });
    }
    return true;
  };
  child.kill = () => {
    fallbackInvoked = true;
    queueMicrotask(() => {
      child.emit('exit', null, 'SIGTERM');
      child.emit('close', null, 'SIGTERM');
    });
    return true;
  };
  const nextProcess = createEmergencyNextProcess({
    env: {},
    forkChild: () => {
      queueMicrotask(() => child.emit('message', {
        type: 'ready',
        port: 43126,
        distDir: path.join('.next-emergency-local-verification', 'dev'),
      }));
      return child;
    },
    shutdownTimeoutMs: 5,
  });

  await nextProcess.start();
  let shutdownFailure;
  try {
    await nextProcess.stop();
  } catch (error) {
    shutdownFailure = error;
  }

  assert.ok(shutdownFailure);
  const diagnostics = shutdownFailure.shutdownDiagnostics;
  assert.equal(diagnostics.shutdownAcknowledged, true);
  assert.ok(Date.parse(diagnostics.shutdownAcknowledgedAt));
  assert.equal(diagnostics.pendingCleanupStep, null);
  assert.equal(diagnostics.shutdownTimeoutExpired, true);
  assert.equal(diagnostics.terminationFallbackInvoked, true);
  assert.equal(fallbackInvoked, true);
  assert.equal(diagnostics.childExitConfirmed, true);
  assert.equal(diagnostics.childExitCode, null);
  assert.equal(diagnostics.childExitSignal, 'SIGTERM');
  assert.deepEqual(diagnostics.activeResourceDiagnostics, {
    capturedAt: '2026-10-25T19:16:08.721Z',
    ipcChannelConnected: true,
    httpServerListening: false,
    activeResourceTypeCounts: [{ type: 'Pipe', count: 1 }, { type: 'Timeout', count: 1 }],
    activeHandleTypeCounts: [{ type: 'Socket', count: 2 }],
  });
  assert.deepEqual(diagnostics.activeResourceSnapshots, []);
  const serialized = JSON.stringify(diagnostics);
  assert.doesNotMatch(serialized, /postgresql:\/\/|password|sensitive-token-value/i);
});

test('Next shutdown timeout reports pending cleanup and fallback exit to parent cleanup', async () => {
  const state = { dropped: false };
  const child = createFakeChild();
  child.send = (message) => {
    if (message.type === 'shutdown') {
      queueMicrotask(() => child.emit('message', {
        type: 'shutdown-progress',
        step: 'next-app-close',
        state: 'starting',
      }));
    }
    return true;
  };
  let fallbackInvoked = false;
  child.kill = () => {
    fallbackInvoked = true;
    queueMicrotask(() => child.emit('exit', null, 'SIGTERM'));
    return true;
  };
  let parentCleanupAttempted = false;
  let shutdownFailure;
  const provisioningUrl = 'postgresql://mock:mock@127.0.0.1:5433/postgres?sslmode=disable';
  const replay = await withDisposablePostgres({
    provisioningUrl,
    ClientType: createFakePostgresClientType(state),
    action: async () => {
      const nextProcess = createEmergencyNextProcess({
        env: {},
        forkChild: () => {
          queueMicrotask(() => child.emit('message', {
            type: 'ready',
            port: 43124,
            distDir: path.join('.next-emergency-local-verification', 'dev'),
          }));
          return child;
        },
        shutdownTimeoutMs: 5,
        stdioCloseTimeoutMs: 5,
      });
      await nextProcess.start();
      child.stderr.write('Uncaught TypeError: patient private-id token=secret-value\n    at render (C:\\private\\patient-profile.tsx:9:1)\n');
      try {
        assert.equal(nextProcess.assertRunning(), true);
      } finally {
        try { await nextProcess.stop(); } catch (error) { shutdownFailure = error; }
        parentCleanupAttempted = true;
      }
    },
  });

  assert.ok(shutdownFailure);
  assert.equal(fallbackInvoked, true);
  assert.equal(parentCleanupAttempted, true);
  assert.equal(replay.cleaned, true);
  assert.equal(state.dropped, true);
  assert.match(shutdownFailure.message, /Shutdown diagnostics/);
  assert.doesNotMatch(shutdownFailure.message, /private-id|secret-value|C:\\\\private/);
  assert.equal(shutdownFailure.shutdownDiagnostics.stdioCloseObserved, false);
  assert.equal(shutdownFailure.shutdownDiagnostics.stdioClosedAt, null);
  assert.equal(shutdownFailure.shutdownDiagnostics.stdioCloseWaitStatus, 'timed-out');
  assert.equal(shutdownFailure.shutdownDiagnostics.nextServerOutputDiagnostics.eventCount, 1);
  assert.equal(shutdownFailure.shutdownDiagnostics.nextServerOutputDiagnostics.events[0].errorName, 'TypeError');
  assert.equal(shutdownFailure.shutdownDiagnostics.nextServerOutputDiagnostics.events[0].phase, 'request');
  assert.deepEqual(shutdownFailure.shutdownDiagnostics.nextServerOutputDiagnostics.events[0].sourceLabels, ['patient-profile']);
  const { nextServerOutputDiagnostics, ...snapshotWithoutOutputDiagnostics } = shutdownFailure.shutdownDiagnostics;
  assert.deepEqual(snapshotWithoutOutputDiagnostics, {
    gracefulShutdownRequestedAt: shutdownFailure.shutdownDiagnostics.gracefulShutdownRequestedAt,
    shutdownAcknowledged: false,
    shutdownAcknowledgedAt: null,
    shutdownError: null,
    activeResourceDiagnostics: null,
    activeResourceSnapshots: [],
    stdioCloseObserved: false,
    stdioClosedAt: null,
    stdioCloseWaitStatus: 'timed-out',
    patientProfileHttpDiagnostics: null,
    patientProfileRequestErrors: null,
    shutdownTimeoutExpired: true,
    terminationFallbackInvoked: true,
    terminationFallbackError: null,
    childExitConfirmed: true,
    childExitCode: null,
    childExitSignal: 'SIGTERM',
    childExitedAt: shutdownFailure.shutdownDiagnostics.childExitedAt,
    pendingCleanupStep: 'next-app-close',
    readyAcknowledged: true,
    startupErrorMessageReceived: false,
    startupErrorObserved: false,
    startupFailureDiagnostics: null,
    startupFailureSummaryStatus: 'unavailable',
    requiredServerFilesAccessCount: 0,
    requiredServerFilesAccesses: [],
  });
  assert.equal(nextServerOutputDiagnostics.eventCount, 1);
  assert.equal(nextServerOutputDiagnostics.events[0].errorName, 'TypeError');
  assert.ok(Date.parse(shutdownFailure.shutdownDiagnostics.gracefulShutdownRequestedAt));
  assert.ok(Date.parse(shutdownFailure.shutdownDiagnostics.childExitedAt));
});

test('shutdown snapshots bracket app cleanup and capture one event-loop turn afterward', async () => {
  const sequence = [];
  const snapshots = [];
  const priorPool = global.pgPool;
  global.pgPool = { async end() { sequence.push('pool-close'); } };
  const server = {
    listening: true,
    close(callback) {
      sequence.push('http-close');
      this.listening = false;
      callback();
    },
  };
  const app = {
    async close() {
      sequence.push('app-close-start');
      await Promise.resolve();
      sequence.push('registered-cleanup-listeners-complete');
    },
  };
  try {
    await closeWorkerResources({
      server,
      app,
      async onResourceSnapshot(phase) {
        sequence.push(`snapshot:${phase}`);
        snapshots.push(captureActiveResourceDiagnostics(server, phase));
      },
    });
  } finally {
    if (priorPool === undefined) delete global.pgPool;
    else global.pgPool = priorPool;
  }

  assert.ok(sequence.indexOf('http-close') < sequence.indexOf('snapshot:before-app-close'));
  assert.ok(sequence.indexOf('snapshot:before-app-close') < sequence.indexOf('app-close-start'));
  assert.ok(sequence.indexOf('registered-cleanup-listeners-complete') < sequence.indexOf('snapshot:after-app-close-and-cleanup-listeners'));
  assert.ok(sequence.indexOf('snapshot:after-app-close-and-cleanup-listeners') < sequence.indexOf('pool-close'));
  assert.ok(sequence.indexOf('pool-close') < sequence.indexOf('snapshot:after-one-event-loop-turn'));
  assert.deepEqual(snapshots.map((snapshot) => snapshot.phase), [
    'before-app-close',
    'after-app-close-and-cleanup-listeners',
    'after-one-event-loop-turn',
  ]);
  for (const snapshot of snapshots) {
    assert.ok(Array.isArray(snapshot.activeResourceTypeCounts));
    assert.ok(Array.isArray(snapshot.activeHandleTypeCounts));
    assert.ok(Array.isArray(snapshot.activeRequestTypeCounts));
    assert.equal(snapshot.upgradedSocketCountAvailable, false);
    assert.equal(Object.hasOwn(snapshot, 'upgradedSocketCount'), false);
  }
});

test('resource snapshot normalization safely accepts missing optional counters', () => {
  assert.deepEqual(normalizeActiveResourceDiagnostics({
    phase: 'after-one-event-loop-turn',
    capturedAt: '2026-10-27T00:00:00.000Z',
    ipcChannelConnected: true,
    upgradedSocketCountAvailable: false,
  }), {
    phase: 'after-one-event-loop-turn',
    capturedAt: '2026-10-27T00:00:00.000Z',
    ipcChannelConnected: true,
    upgradedSocketCountAvailable: false,
  });
  assert.equal(normalizeActiveResourceDiagnostics(null), null);
});

test('CDP navigation diagnostics record command identity and acknowledged response timing', async () => {
  const socket = createFakeWebSocket();
  const commandUpdates = [];
  let clock = 1000;
  const client = createCdpClient(socket, {
    now: () => (clock += 10),
    onNavigationDiagnostic: (command) => commandUpdates.push(command),
  });
  const response = client.send('Page.navigate', { url: 'http://127.0.0.1:4000/emergency' });
  const sent = socket.lastSent;
  socket.emit('message', { data: JSON.stringify({ id: sent.id, result: { frameId: 'frame-safe' } }) });

  assert.deepEqual(await response, { frameId: 'frame-safe' });
  assert.equal(sent.method, 'Page.navigate');
  assert.equal(commandUpdates[0].id, sent.id);
  assert.equal(commandUpdates[0].name, 'Page.navigate');
  assert.ok(Date.parse(commandUpdates[0].sentAt));
  assert.ok(Date.parse(commandUpdates.at(-1).responseAt));
  assert.equal(commandUpdates.at(-1).outcome, 'response');
  assert.ok(commandUpdates.at(-1).elapsedMs >= 0);
});

test('CDP socket close and error are distinguished from unanswered navigation timeout', async () => {
  const closedSocket = createFakeWebSocket();
  const closedClient = createCdpClient(closedSocket, { timeoutMs: 100 });
  const closedCommand = closedClient.send('Page.navigate');
  closedSocket.emit('close', { code: 1006, wasClean: false, reason: 'connection closed' });
  let closedFailure;
  await assert.rejects(closedCommand, (error) => {
    closedFailure = error;
    return error.kind === 'socket-closed';
  });
  assert.deepEqual(classifyCdpNavigationFailure({ kind: 'socket-closed' }), {
    checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED',
    outcome: 'socket-closed-before-response',
  });
  assert.equal(closedClient.diagnostics.socketEvents[0].type, 'close');
  assert.equal(closedClient.diagnostics.socketEvents[0].code, 1006);
  const closeResult = createCdpNavigationFailureResult(closedFailure, null);
  const closeFinal = buildEmergencyDiagnosticResult({
    status: 'COMPLETE_WITH_ENVIRONMENT_LIMITATION',
    checks: [closeResult.check],
  });
  assert.equal(closeFinal.checkCount, 1);
  assert.equal(closeFinal.blocked.length, 1);
  assert.equal(closeFinal.failures.length, 0);
  assert.equal(closeFinal.passed, 0);

  const errorSocket = createFakeWebSocket();
  const errorClient = createCdpClient(errorSocket, { timeoutMs: 100 });
  const errorCommand = errorClient.send('Page.navigate');
  errorSocket.emit('error', { error: new Error('Bearer abc.def_xyz-123== at postgres://user:secret@127.0.0.1/db') });
  let transportFailure;
  await assert.rejects(errorCommand, (error) => {
    transportFailure = error;
    return error.kind === 'socket-error';
  });
  assert.deepEqual(classifyCdpNavigationFailure({ kind: 'socket-error' }), {
    checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED',
    outcome: 'socket-error-before-response',
  });
  assert.equal(errorClient.diagnostics.socketEvents[0].type, 'error');
  assert.doesNotMatch(JSON.stringify(errorClient.diagnostics), /abc\.def_xyz|postgres:\/\/user:secret/i);
  const transportResult = createCdpNavigationFailureResult(transportFailure, null);
  assert.equal(transportResult.check.status, 'BROWSER_ENVIRONMENT_BLOCKED');
  assert.doesNotMatch(JSON.stringify(transportResult), /abc\.def_xyz|postgres:\/\/user:secret/i);

  const timeoutSocket = createFakeWebSocket();
  let timeoutCommand;
  const timeoutClient = createCdpClient(timeoutSocket, {
    timeoutMs: 5,
    onNavigationDiagnostic: (command) => { timeoutCommand = command; },
  });
  let timeoutFailure;
  await assert.rejects(timeoutClient.send('Page.navigate'), (error) => {
    timeoutFailure = error;
    return error.kind === 'timeout';
  });
  assert.deepEqual(classifyCdpNavigationFailure({ kind: 'timeout' }), {
    checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED',
    outcome: 'cdp-timeout',
  });
  assert.equal(timeoutClient.diagnostics.socketEvents.length, 0);
  const timeoutResult = createCdpNavigationFailureResult(timeoutFailure, timeoutCommand);
  assert.equal(timeoutCommand.outcome, 'timeout');
  assert.equal(timeoutCommand.responseAt, null, 'an unanswered command must not claim a response timestamp');
  const timeoutFinal = buildEmergencyDiagnosticResult({
    status: 'COMPLETE_WITH_ENVIRONMENT_LIMITATION',
    checks: [timeoutResult.check],
  });
  assert.equal(timeoutFinal.checkCount, 1);
  assert.equal(timeoutFinal.blocked.length, 1);
  assert.equal(timeoutFinal.failures.length, 0);
  assert.equal(timeoutFinal.passed, 0);
});

test('explicit CDP navigation errors retain bounded safe details', async () => {
  const socket = createFakeWebSocket();
  const updates = [];
  const client = createCdpClient(socket, { onNavigationDiagnostic: (command) => updates.push(command) });
  const result = client.send('Page.navigate');
  socket.emit('message', {
    data: JSON.stringify({ id: socket.lastSent.id, error: { code: -32000, message: 'Bearer abc.def_xyz-123== failed to navigate' } }),
  });

  let protocolFailure;
  await assert.rejects(result, (error) => {
    protocolFailure = error;
    return error.kind === 'cdp-error';
  });
  assert.equal(updates.at(-1).outcome, 'cdp-error');
  assert.deepEqual(classifyCdpNavigationFailure({ kind: 'cdp-error' }), {
    checkStatus: 'FAIL',
    outcome: 'explicit-cdp-error',
  });
  assert.ok(Number.isSafeInteger(updates.at(-1).id));
  assert.equal(updates.at(-1).name, 'Page.navigate');
  assert.ok(Date.parse(updates.at(-1).responseAt));
  assert.ok(updates.at(-1).elapsedMs >= 0);
  assert.equal(updates.at(-1).error.code, -32000);
  assert.doesNotMatch(JSON.stringify(updates), /abc\.def_xyz/);
  const classified = createCdpNavigationFailureResult(protocolFailure, updates.at(-1));
  assert.equal(classified.check.status, 'FAIL');
  assert.match(classified.check.detail, /Page\.navigate returned an explicit CDP error/);
  assert.match(classified.check.detail, /responseAt/);
  assert.match(classified.check.detail, /elapsedMs/);
  assert.doesNotMatch(classified.check.detail, /abc\.def_xyz/);
  const finalResult = buildEmergencyDiagnosticResult({
    status: 'FAIL',
    checks: [classified.check],
    browserDiagnostics: { navigation: { outcome: classified.outcome, command: updates.at(-1) } },
  });
  assert.equal(finalResult.checkCount, 1, 'one navigation error must produce exactly one final check');
  assert.equal(finalResult.failures.length, 1);
  assert.equal(finalResult.blocked.length, 0, 'an explicit protocol error cannot be downgraded to blocked');
  assert.equal(finalResult.passed, 0, 'an explicit protocol error cannot be reported as passed');
  assert.equal(finalResult.browserDiagnostics.navigation.command.error.message, 'Bearer [redacted] failed to navigate');
});

test('opt-in CDP browser diagnostics capture bounded redacted console and uncaught exception events', () => {
  const disabledSocket = createFakeWebSocket();
  const disabledCollector = createCdpBrowserDiagnostics();
  createCdpClient(disabledSocket, { onProtocolEvent: disabledCollector.handleProtocolEvent });
  disabledSocket.emit('message', JSON.stringify({ method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [{ type: 'string', value: 'hidden by default' }] } }));
  assert.deepEqual(disabledCollector.snapshot(), { enabled: false, events: [], truncated: false, droppedEventCount: 0 });

  const socket = createFakeWebSocket();
  const collector = createCdpBrowserDiagnostics({
    enabled: true,
    maxEvents: 2,
    maxOutputChars: 1800,
    maxTextLength: 80,
    maxStackFrames: 3,
    now: () => Date.parse('2026-10-28T17:00:00.000Z'),
  });
  createCdpClient(socket, { onProtocolEvent: collector.handleProtocolEvent });
  socket.emit('message', JSON.stringify({
    method: 'Runtime.consoleAPICalled',
    params: {
      type: 'error',
      args: [{ type: 'string', value: 'Bearer abc.def_xyz-123== user@example.invalid 1234567890 password=secret-value' }],
    },
  }));
  socket.emit('message', JSON.stringify({
    method: 'Runtime.exceptionThrown',
    params: {
      exceptionDetails: {
        text: 'Uncaught failure for user@example.invalid; token=exception-secret',
        exception: { description: 'Bearer exception.token_value== failed' },
        stackTrace: { callFrames: Array.from({ length: 10 }, (_, index) => ({
          functionName: `handler${index}`,
          url: `https://user@example.invalid/private/module${index}.js?token=hidden`,
          lineNumber: index + 1,
          columnNumber: 1,
        })) },
      },
    },
  }));
  socket.emit('message', JSON.stringify({ method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [{ type: 'string', value: 'third event is dropped' }] } }));

  const diagnostic = collector.snapshot();
  const serialized = JSON.stringify(diagnostic);
  assert.equal(diagnostic.enabled, true);
  assert.equal(diagnostic.events.length, 2);
  assert.equal(diagnostic.events[0].type, 'console-error');
  assert.equal(diagnostic.events[1].type, 'uncaught-exception');
  assert.equal(diagnostic.events[1].stack.length, 3);
  assert.equal(diagnostic.truncated, true);
  assert.equal(diagnostic.droppedEventCount, 1);
  assert.ok(diagnostic.events.every((event) => event.text.length <= 80));
  assert.ok(serialized.length <= 1800);
  assert.doesNotMatch(serialized, /abc\.def_xyz|user@example\.invalid|secret-value|exception-secret|1234567890|\?token=hidden/i);
  assert.match(serialized, /redacted email/);
});

test('opt-in workspace-timeout diagnostics capture bounded page state and per-fragment presence safely', async () => {
  let evaluationCount = 0;
  const disabled = await captureEmergencyWorkspaceTimeoutDiagnostics({
    evaluate: async () => { evaluationCount += 1; return {}; },
  });
  assert.equal(disabled, null);
  assert.equal(evaluationCount, 0, 'page state must not be collected unless explicitly enabled');

  const diagnostic = await captureEmergencyWorkspaceTimeoutDiagnostics({
    enabled: true,
    now: () => Date.parse('2026-10-28T17:01:00.000Z'),
    evaluate: async (expression) => {
      evaluationCount += 1;
      assert.match(expression, /document\.readyState/);
      assert.match(expression, /location\.pathname/);
      assert.match(expression, /text\.slice\(0, 1200\)/);
      assert.match(expression, /text\.includes\(fragment\)/);
      const fullBodyText = `Emergency & Triage Bearer body.token_value== user@example.invalid 1234567890 patient id: PATIENT-SECRET ${'visible text '.repeat(120)} draft created`;
      return runInNewContext(expression, {
        document: {
          body: { innerText: fullBodyText },
          readyState: 'complete',
          title: 'Emergency user@example.invalid',
        },
        location: { pathname: '/emergency?access_token=hidden#section' },
      });
    },
  });
  const serialized = JSON.stringify(diagnostic);

  assert.equal(evaluationCount, 1);
  assert.equal(diagnostic.readyState, 'complete');
  assert.equal(diagnostic.title, 'Emergency [redacted email]');
  assert.equal(diagnostic.urlPath, '/emergency');
  assert.equal(diagnostic.bodyTextTruncated, true);
  assert.ok(diagnostic.visibleBodyText.length <= 900);
  assert.doesNotMatch(diagnostic.visibleBodyText, /draft created/, 'the matching fragment is beyond the returned excerpt');
  assert.deepEqual(diagnostic.requiredTextFragments, [
    { fragment: 'Emergency & Triage', present: true },
    { fragment: 'Episode opened', present: false },
    { fragment: 'draft created', present: true },
  ]);
  assert.ok(serialized.length < 1800);
  assert.doesNotMatch(serialized, /body\.token_value|user@example\.invalid|1234567890|PATIENT-SECRET|access_token=hidden/i);

  const failedCapture = await captureEmergencyWorkspaceTimeoutDiagnostics({
    enabled: true,
    evaluate: async () => { throw new Error('Bearer capture.secret== user@example.invalid'); },
  });
  assert.match(failedCapture.captureError, /Bearer \[redacted\]/);
  assert.doesNotMatch(JSON.stringify(failedCapture), /capture\.secret|user@example\.invalid/);
  assert.ok(failedCapture.requiredTextFragments.every((fragment) => fragment.present === null));
});

test('read-only browser session switch removes privileged bootstrap before storing and reloading, and reports context readiness safely', async () => {
  const accessToken = 'synthetic-secret-token';
  const calls = [];
  const switched = await switchEmergencyReadOnlyBrowserSession({
    bootstrapIdentifier: 'bootstrap-id',
    expectedToken: accessToken,
    session: { accessToken, displayName: 'Synthetic Read-only User' },
    cdp: async (method, params) => { calls.push(['cdp', method, params]); return {}; },
    evaluate: async (expression) => {
      calls.push(['evaluate']);
      assert.match(expression, /sessionStorage\.setItem/);
      return true;
    },
  });
  assert.deepEqual(calls.map(([kind, method]) => kind === 'cdp' ? method : kind), [
    'Page.removeScriptToEvaluateOnNewDocument',
    'evaluate',
    'Page.reload',
  ]);
  assert.deepEqual(switched, {
    privilegedBootstrapRemovalConfirmed: true,
    storedSessionMatchesExpectedBeforeReload: true,
    reloadRequested: true,
    failureStage: null,
  });
  assert.doesNotMatch(JSON.stringify(switched), /synthetic-secret-token/);

  const removalFailed = await switchEmergencyReadOnlyBrowserSession({
    bootstrapIdentifier: 'bootstrap-id',
    expectedToken: accessToken,
    session: { accessToken },
    cdp: async () => { throw new Error('protocol failure'); },
    evaluate: async () => { throw new Error('must not evaluate'); },
  });
  assert.equal(removalFailed.failureStage, 'privileged-bootstrap-removal');
  assert.equal(removalFailed.privilegedBootstrapRemovalConfirmed, false);
  assert.equal(removalFailed.storedSessionMatchesExpectedBeforeReload, false);
  assert.equal(removalFailed.reloadRequested, false);
  assert.doesNotMatch(JSON.stringify(removalFailed), /synthetic-secret-token/);

  const contextState = inspectEmergencyReadOnlyContextState({
    ...switched,
    storedSessionMatchesExpectedAfterReload: true,
    shellIdentityMatchesExpected: true,
    authContextReady: true,
    authContextIdentityMatches: true,
    authContextPermissionsMatch: true,
  });
  assert.deepEqual(contextState.failedChecks, []);
  const incompleteContext = inspectEmergencyReadOnlyContextState({ ...switched, authContextReady: false });
  assert.deepEqual(incompleteContext.failedChecks, [
    'storedSessionMatchesExpectedAfterReload',
    'shellIdentityMatchesExpected',
    'authContextReady',
    'authContextIdentityMatches',
    'authContextPermissionsMatch',
  ]);
});
