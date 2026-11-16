import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import patientVisitBrowser from './helpers/patient-visit-continuity-browser.cjs';
import emergencyCdpClient from './helpers/emergency-cdp-client.cjs';
import patientVisitWorkerHttp from './helpers/patient-visit-worker-http-diagnostics.cjs';
import {
  patientVisitLabResultStatus,
  patientVisitPanelState,
  patientVisitProfileHref,
} from '../src/modules/patient-visit-continuity/profile-links.mjs';

const {
  inspectPatientVisitBrowserFailure,
  cleanupPatientVisitBrowser,
  classifyPatientVisitNetworkFailure,
  createPatientVisitNavigationTraceCollector,
  createPatientVisitUnmatchedResponseCollector,
  createPatientVisitBrowserLifecycleTracker,
  inspectPatientVisitTargetMetadata,
  inspectPatientVisitNavigationDiagnostic,
  inspectPatientVisitProfileReadiness,
  requirePatientVisitNavigationAcknowledgement,
  readPatientVisitRuntimeEvaluation,
  resolvePatientVisitProfileOutcome,
  snapshotPatientVisitBrowserLifecycle,
  waitForPatientVisitBrowserCondition,
} = patientVisitBrowser;
const { createCdpClient } = emergencyCdpClient;
const {
  createPatientVisitWorkerHttpDiagnostics,
  isPatientProfileRequestCandidate,
  normalizePatientVisitWorkerHttpDiagnostics,
  wrapPatientVisitRequestHandler,
} = patientVisitWorkerHttp;

test('patient profile links keep appointment, encounter, and Lab result navigation tied to their record', () => {
  assert.equal(patientVisitProfileHref('appointment', 'patient-1', 'appointment-1'), '/appointments?appointmentId=appointment-1');
  assert.equal(patientVisitProfileHref('encounter', 'patient/1', 'encounter-1'), '/clinical/patient%2F1?encounterId=encounter-1');
  assert.equal(patientVisitProfileHref('lab-result', 'patient-1', 'result-1'), '/laboratory?resultId=result-1');
  assert.equal(patientVisitProfileHref('encounter', 'patient-1', ''), null);
  assert.equal(patientVisitProfileHref('unsupported', 'patient-1', 'record-1'), null);
});

test('patient profile Lab status comes from the result and does not inherit an in-progress order status', () => {
  assert.equal(patientVisitLabResultStatus({ result_status: 'final', lab_order_status: 'in_progress' }), 'final');
  assert.equal(patientVisitLabResultStatus({ resultStatus: 'preliminary', status: 'in_progress' }), 'preliminary');
  assert.equal(patientVisitLabResultStatus({ status: 'in_progress', lab_order_status: 'completed' }), '');
  assert.equal(patientVisitLabResultStatus({ status: 'final', lab_order_status: 'in_progress' }), '');
  assert.equal(patientVisitLabResultStatus(null), '');
});

test('patient profile preserves loading, empty, ready, and non-misleading API error panel states', () => {
  assert.equal(patientVisitPanelState({ loading: true, error: '', empty: true }), 'loading');
  assert.equal(patientVisitPanelState({ loading: false, error: '', empty: true }), 'empty');
  assert.equal(patientVisitPanelState({ loading: false, error: '', empty: false }), 'ready');
  assert.equal(patientVisitPanelState({ loading: false, error: 'API failure', empty: false }), 'error');
});

test('browser profile readiness waits for every required record, identity, and permission check while retaining partial results', () => {
  const allPresent = inspectPatientVisitProfileReadiness({
    patient: true,
    appointment: true,
    encounter: true,
    lab: true,
    finalResult: true,
    identity: true,
    shellIdentity: true,
    controlsHidden: true,
  });
  assert.equal(allPresent.ready, true);
  assert.deepEqual(allPresent.missingChecks, []);
  assert.deepEqual(Object.values(allPresent.checks), Array(7).fill(true));

  const partial = inspectPatientVisitProfileReadiness({
    patient: true,
    appointment: true,
    encounter: false,
    lab: true,
    finalResult: false,
    identity: true,
    shellIdentity: true,
    controlsHidden: true,
  });
  assert.equal(partial.ready, false);
  assert.deepEqual(partial.missingChecks, ['plannedEncounterShown', 'verifiedLabResultShown']);
  assert.deepEqual(partial.checks, {
    patientProfileMatches: true,
    bookedAppointmentShown: true,
    plannedEncounterShown: false,
    verifiedLabResultShown: false,
    readOnlyIdentityAndPermissions: true,
    readOnlyShellIdentity: true,
    readOnlyControlsHidden: true,
  });
});

test('browser evaluation and Page.navigate diagnostics preserve safe error identity without exposing sensitive messages', async () => {
  const sensitiveMessage = 'Patient Sample MRN: HOSP-123456; record a6000000-0000-4000-8000-000000000001 token=eyJhbGciOiJIUzI1NiJ9.payload.signature';
  let evaluationError;
  try {
    readPatientVisitRuntimeEvaluation({ exceptionDetails: { text: sensitiveMessage } });
  } catch (error) { evaluationError = error; }
  assert.ok(evaluationError instanceof Error);
  assert.equal(evaluationError.code, 'BROWSER_EVALUATION_FAILED');

  const evaluationTimeout = resolvePatientVisitProfileOutcome(null, null, evaluationError);
  assert.equal(evaluationTimeout.profileReadiness.status, 'timeout');
  assert.equal(evaluationTimeout.profileReadiness.ready, false);
  assert.equal(evaluationTimeout.failure.missingChecks.length, 7);
  const evaluationFailure = evaluationTimeout.failure;
  assert.deepEqual(evaluationFailure, {
    stage: 'patient-profile-navigation',
    code: 'browser-verification-error',
    errorName: 'Error',
    errorCode: 'BROWSER_EVALUATION_FAILED',
    missingChecks: [
      'patientProfileMatches', 'bookedAppointmentShown', 'plannedEncounterShown',
      'verifiedLabResultShown', 'readOnlyIdentityAndPermissions', 'readOnlyShellIdentity',
      'readOnlyControlsHidden',
    ],
  });
  assert.equal(JSON.stringify(evaluationFailure).includes(sensitiveMessage), false);
  assert.doesNotMatch(JSON.stringify(evaluationFailure), /HOSP-123456|a6000000|eyJhbGci|payload|signature/i);

  const ordinaryTimeout = resolvePatientVisitProfileOutcome(null, { patient: true }, null);
  assert.deepEqual(ordinaryTimeout.failure, {
    stage: 'patient-profile-readiness',
    code: 'profile-readiness-timeout',
    missingChecks: [
      'bookedAppointmentShown', 'plannedEncounterShown', 'verifiedLabResultShown',
      'readOnlyIdentityAndPermissions', 'readOnlyShellIdentity', 'readOnlyControlsHidden',
    ],
  });

  let recoveredEvaluationError = null;
  let attempts = 0;
  const allReady = inspectPatientVisitProfileReadiness({
    patient: true,
    appointment: true,
    encounter: true,
    lab: true,
    finalResult: true,
    identity: true,
    shellIdentity: true,
    controlsHidden: true,
  });
  const recoveredProfile = await waitForPatientVisitBrowserCondition(() => {
    try {
      if (attempts++ === 0) throw evaluationError;
      recoveredEvaluationError = null;
      return { snapshot: {}, readiness: allReady };
    } catch (error) {
      recoveredEvaluationError = error;
      throw error;
    }
  }, { timeoutMs: 1000, pollIntervalMs: 1 });
  const recoveredOutcome = resolvePatientVisitProfileOutcome(
    recoveredProfile,
    recoveredProfile?.snapshot,
    recoveredEvaluationError,
  );
  assert.equal(recoveredOutcome.profileReadiness.status, 'ready');
  assert.equal(Object.hasOwn(recoveredOutcome, 'failure'), false);

  let propagatedEvaluationError;
  try {
    await waitForPatientVisitBrowserCondition(
      () => readPatientVisitRuntimeEvaluation({ exceptionDetails: { text: sensitiveMessage } }),
      { timeoutMs: 4, pollIntervalMs: 1, propagateLastError: true },
    );
  } catch (error) { propagatedEvaluationError = error; }
  assert.ok(propagatedEvaluationError instanceof Error);
  const propagatedFailure = inspectPatientVisitBrowserFailure('appointment-navigation', propagatedEvaluationError);
  assert.equal(propagatedFailure.errorCode, 'BROWSER_EVALUATION_FAILED');
  assert.equal(propagatedFailure.stage, 'appointment-navigation');
  assert.doesNotMatch(JSON.stringify(propagatedFailure), /HOSP-123456|a6000000|eyJhbGci|payload|signature/i);

  let pageNavigateError;
  try { requirePatientVisitNavigationAcknowledgement({ errorText: sensitiveMessage }); }
  catch (error) { pageNavigateError = error; }
  assert.ok(pageNavigateError instanceof Error);
  const pageNavigateFailure = inspectPatientVisitBrowserFailure('patient-profile-navigation', pageNavigateError);
  assert.deepEqual(pageNavigateFailure, {
    stage: 'patient-profile-navigation',
    code: 'patient-profile-navigation-failed',
    errorName: 'Error',
    errorCode: 'BROWSER_VERIFICATION_ERROR',
  });
  assert.doesNotMatch(JSON.stringify(pageNavigateFailure), /HOSP-123456|a6000000|eyJhbGci|payload|signature/i);

  async function captureRejection(promise) {
    let captured;
    try { await promise; } catch (error) { captured = error; }
    assert.ok(captured instanceof Error, 'CDP command should reject with its original Error object');
    return captured;
  }

  async function cdpFailure(kind) {
    const socket = new EventEmitter();
    socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
    const client = createCdpClient(socket, { timeoutMs: 8 });
    const pending = client.send('Page.navigate', { url: 'http://127.0.0.1/private?token=must-not-appear' });
    if (kind === 'socket-closed') {
      socket.emit('close', { code: 1006, wasClean: false, reason: sensitiveMessage });
    } else if (kind === 'socket-error') {
      socket.emit('error', { error: new TypeError(sensitiveMessage) });
    } else if (kind === 'cdp-error') {
      socket.emit('message', {
        data: JSON.stringify({ id: socket.lastSent.id, error: { code: -32001, message: sensitiveMessage } }),
      });
    }
    return captureRejection(pending);
  }

  const expectedCdpCodes = {
    timeout: 'CDP_TIMEOUT',
    'socket-closed': 'CDP_SOCKET_CLOSED',
    'socket-error': 'CDP_SOCKET_ERROR',
    'cdp-error': 'CDP_PROTOCOL_ERROR',
  };
  for (const [kind, errorCode] of Object.entries(expectedCdpCodes)) {
    const error = await cdpFailure(kind);
    assert.equal(error.kind, kind, 'the CDP client supplies the kind consumed by the diagnostic mapper');
    const navigationFailure = inspectPatientVisitBrowserFailure('patient-profile-navigation', error);
    assert.deepEqual(navigationFailure, {
      stage: 'patient-profile-navigation',
      code: 'browser-verification-error',
      errorName: 'Error',
      errorCode,
      cdpKind: kind,
      ...(kind === 'cdp-error' ? { protocolCode: -32001 } : {}),
    });
    assert.doesNotMatch(JSON.stringify(navigationFailure), /HOSP-123456|a6000000|eyJhbGci|payload|signature|private\?/i);
  }

});

test('Patient Visit navigation diagnostics retain bounded response metadata and exclude command parameters', async () => {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
  let clock = Date.parse('2026-11-01T12:00:00.000Z');
  let navigationDiagnostic = null;
  const client = createCdpClient(socket, {
    now: () => (clock += 5),
    onNavigationDiagnostic: (command) => {
      navigationDiagnostic = inspectPatientVisitNavigationDiagnostic(command, socket.readyState);
    },
  });
  const command = client.send('Page.navigate', {
    url: 'http://127.0.0.1:4000/patients/synthetic-patient?token=must-not-appear',
  });
  const sent = socket.lastSent;
  socket.emit('message', { data: JSON.stringify({ id: sent.id, result: { frameId: 'private-frame-id' } }) });
  await command;

  assert.deepEqual(navigationDiagnostic, {
    commandName: 'Page.navigate',
    commandId: sent.id,
    sentAt: '2026-11-01T12:00:00.005Z',
    responseAt: '2026-11-01T12:00:00.010Z',
    failureAt: null,
    outcome: 'response',
    elapsedMs: 10,
    webSocketReadyState: 1,
  });
  const output = JSON.stringify(navigationDiagnostic);
  assert.doesNotMatch(output, /patients\/synthetic|must-not-appear|private-frame-id|url|params|token/i);
  assert.equal(inspectPatientVisitNavigationDiagnostic({ name: 'Runtime.evaluate', id: 3 }, 1), null);
});

test('Patient Visit navigation timeout preserves command timing and failure mapping distinguishes transport outcomes', async () => {
  const timeoutSocket = new EventEmitter();
  timeoutSocket.readyState = 1;
  timeoutSocket.send = (payload) => { timeoutSocket.lastSent = JSON.parse(payload); };
  let timeoutClock = Date.parse('2026-11-01T12:01:00.000Z');
  let timeoutDiagnostic = null;
  const timeoutClient = createCdpClient(timeoutSocket, {
    timeoutMs: 8,
    now: () => (timeoutClock += 5),
    onNavigationDiagnostic: (command) => {
      timeoutDiagnostic = inspectPatientVisitNavigationDiagnostic(command, timeoutSocket.readyState);
    },
  });
  let timeoutError;
  await assert.rejects(timeoutClient.send('Page.navigate', { url: 'https://private.example/patient?token=secret' }), (error) => {
    timeoutError = error;
    return error.kind === 'timeout';
  });
  assert.equal(timeoutDiagnostic.commandName, 'Page.navigate');
  assert.equal(timeoutDiagnostic.commandId, timeoutSocket.lastSent.id);
  assert.equal(timeoutDiagnostic.sentAt, '2026-11-01T12:01:00.005Z');
  assert.equal(timeoutDiagnostic.responseAt, null);
  assert.ok(Date.parse(timeoutDiagnostic.failureAt));
  assert.equal(timeoutDiagnostic.outcome, 'timeout');
  assert.ok(timeoutDiagnostic.elapsedMs >= 8);
  assert.equal(timeoutDiagnostic.webSocketReadyState, 1);
  const timeoutFailure = inspectPatientVisitBrowserFailure(
    'patient-profile-navigation', timeoutError, undefined, timeoutDiagnostic,
  );
  assert.deepEqual(timeoutFailure.navigationDiagnostic, timeoutDiagnostic);
  assert.equal(timeoutFailure.errorCode, 'CDP_TIMEOUT');
  assert.doesNotMatch(JSON.stringify(timeoutFailure), /private\.example|patient\?|secret|token/i);

  async function captureNavigationError(kind) {
    const socket = new EventEmitter();
    socket.readyState = 1;
    socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
    let diagnostic;
    const client = createCdpClient(socket, {
      onNavigationDiagnostic: (command) => {
        if (command.outcome !== 'pending') diagnostic = inspectPatientVisitNavigationDiagnostic(command, socket.readyState);
      },
    });
    const pending = client.send('Page.navigate', { url: 'http://127.0.0.1/private-record?auth=secret' });
    if (kind === 'socket-closed') {
      socket.readyState = 3;
      socket.emit('close', { code: 1006, wasClean: false, reason: 'sensitive socket detail' });
    } else if (kind === 'cdp-error') {
      socket.emit('message', {
        data: JSON.stringify({ id: socket.lastSent.id, error: { code: -32001, message: 'sensitive protocol detail' } }),
      });
    }
    let error;
    await assert.rejects(pending, (caught) => { error = caught; return true; });
    return { error, diagnostic };
  }

  const closed = await captureNavigationError('socket-closed');
  const closedFailure = inspectPatientVisitBrowserFailure('patient-profile-navigation', closed.error, undefined, closed.diagnostic);
  assert.equal(closedFailure.errorCode, 'CDP_SOCKET_CLOSED');
  assert.equal(closedFailure.navigationDiagnostic.outcome, 'socket-closed');
  assert.equal(closedFailure.navigationDiagnostic.webSocketReadyState, 3);

  const protocol = await captureNavigationError('cdp-error');
  const protocolFailure = inspectPatientVisitBrowserFailure('patient-profile-navigation', protocol.error, undefined, protocol.diagnostic);
  assert.equal(protocolFailure.errorCode, 'CDP_PROTOCOL_ERROR');
  assert.equal(protocolFailure.protocolCode, -32001);
  assert.equal(protocolFailure.navigationDiagnostic.outcome, 'cdp-error');
  assert.doesNotMatch(JSON.stringify({ closedFailure, protocolFailure }), /private-record|auth=secret|sensitive socket|sensitive protocol/i);
});

test('Patient Visit browser target diagnostics retain only bounded safe target metadata', () => {
  const target = inspectPatientVisitTargetMetadata({
    id: 'A'.repeat(120),
    type: 'page',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/private-target?token=private-value',
  });
  assert.equal(target.targetType, 'page');
  assert.equal(target.targetIsPage, true);
  assert.equal(target.targetIdExists, true);
  assert.equal(target.targetId.length, 80);
  assert.equal(target.webSocketUrlPresent, true);
  assert.equal(target.webSocketUrlValid, true);

  const invalid = inspectPatientVisitTargetMetadata({
    id: 'target-safe',
    type: 'browser',
    webSocketDebuggerUrl: 'ws://user:password@127.0.0.1:9222/devtools/browser/private',
  });
  assert.equal(invalid.targetIsPage, false);
  assert.equal(invalid.webSocketUrlPresent, true);
  assert.equal(invalid.webSocketUrlValid, false);
  const serialized = JSON.stringify({ target, invalid });
  assert.doesNotMatch(serialized, /9222|ws:\/\/|private-target|private-value|password|private\//i);
});

test('Patient Visit navigation trace correlates bounded lifecycle and main-document network events', () => {
  let clock = Date.parse('2026-11-02T04:00:00.000Z');
  const trace = createPatientVisitNavigationTraceCollector({ now: () => (clock += 1) });
  trace.setTarget({
    id: 'page-target-1',
    type: 'page',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-target-1',
  });
  trace.setMainFrameId('main-frame-1');
  trace.setNetworkDomainEnabled(true);
  const command = inspectPatientVisitNavigationDiagnostic({
    name: 'Page.navigate', id: 11, sentAt: '2026-11-02T04:00:00.000Z', outcome: 'pending', elapsedMs: null,
  }, 1);
  trace.beginNavigation(command);

  const emit = (method, params, extra = {}) => trace.handleProtocolEvent({ method, params, ...extra });
  emit('Page.frameStartedLoading', { frameId: 'main-frame-1', timestamp: 1.25 });
  emit('Page.frameNavigated', {
    timestamp: 1.3,
    frame: { id: 'main-frame-1', loaderId: 'loader-1', url: 'http://127.0.0.1/patients/synthetic-private-id?token=private-value' },
  });
  emit('Page.frameStartedLoading', { frameId: 'child-frame-1', timestamp: 1.35 });
  emit('Page.loadEventFired', { timestamp: 1.4 });
  emit('Network.requestWillBeSent', {
    requestId: 'request-main-1', frameId: 'main-frame-1', type: 'Document', timestamp: 1.5,
    request: { method: 'GET', url: 'http://127.0.0.1/patients/synthetic-private-id?token=private-value', headers: { Authorization: 'Bearer private-token' } },
  });
  emit('Network.requestWillBeSent', {
    requestId: 'request-child-1', frameId: 'child-frame-1', type: 'Document', timestamp: 1.55,
    request: { method: 'GET', url: 'http://127.0.0.1/private-frame' },
  });
  emit('Network.requestWillBeSent', {
    requestId: 'request-script-1', frameId: 'main-frame-1', type: 'Script', timestamp: 1.6,
    request: { method: 'GET', url: 'http://127.0.0.1/private-script' },
  });
  emit('Network.responseReceived', {
    requestId: 'request-main-1', frameId: 'main-frame-1', type: 'Document', timestamp: 1.7,
    response: { status: 200, fromDiskCache: false, fromServiceWorker: true, url: 'http://127.0.0.1/private-response' },
  });
  emit('Network.requestWillBeSent', {
    requestId: 'request-main-fail', frameId: 'main-frame-1', type: 'Document', timestamp: 1.8,
    request: { method: 'GET', url: 'http://127.0.0.1/private-failure' },
  });
  emit('Network.loadingFailed', {
    requestId: 'request-main-fail', type: 'Document', timestamp: 1.9,
    errorText: 'net::ERR_CONNECTION_REFUSED private-value', canceled: false,
  });
  emit('Network.responseReceived', {
    requestId: 'unrelated-request', frameId: 'main-frame-1', type: 'Document', timestamp: 2,
    response: { status: 500 },
  });
  emit('Page.loadEventFired', { timestamp: 2.1 }, { sessionId: 'unrelated-target-session' });
  emit('Page.loadEventFired', { timestamp: 2.15 }, { targetId: 'unrelated-page-target' });
  emit('Inspector.targetCrashed', { status: 'crashed', errorCode: 7, description: 'private crash text' });

  const completedCommand = inspectPatientVisitNavigationDiagnostic({
    name: 'Page.navigate', id: 11, sentAt: command.sentAt, responseAt: '2026-11-02T04:00:00.250Z',
    elapsedMs: 250, outcome: 'response',
  }, 1);
  trace.updateNavigation(completedCommand);
  const beforeLimit = trace.snapshot();

  assert.equal(beforeLimit.navigationCommandId, 11);
  assert.equal(beforeLimit.navigationCommand.outcome, 'response');
  assert.equal(beforeLimit.target.targetIsPage, true);
  assert.equal(beforeLimit.networkCorrelation, 'main-frame-correlated');
  assert.deepEqual(beforeLimit.events.map((event) => event.eventName), [
    'Page.frameStartedLoading',
    'Page.frameNavigated',
    'Page.frameStartedLoading',
    'Page.loadEventFired',
    'Network.requestWillBeSent',
    'Network.responseReceived',
    'Network.requestWillBeSent',
    'Network.loadingFailed',
    'Inspector.targetCrashed',
  ]);
  assert.ok(beforeLimit.events.every((event) => event.navigationCommandId === 11));
  assert.equal(beforeLimit.events[0].mainFrame, true);
  assert.equal(beforeLimit.events[2].mainFrame, false);
  const response = beforeLimit.events.find((event) => event.eventName === 'Network.responseReceived');
  assert.equal(response.status, 200);
  assert.equal(response.fromDiskCache, false);
  assert.equal(response.fromServiceWorker, true);
  const failed = beforeLimit.events.find((event) => event.eventName === 'Network.loadingFailed');
  assert.equal(failed.failureClass, 'connection-refused');
  assert.equal(failed.canceled, false);
  assert.equal(classifyPatientVisitNetworkFailure('unrecognized private browser error'), 'other');
  const safeOutput = JSON.stringify(beforeLimit);
  assert.doesNotMatch(safeOutput, /synthetic-private-id|private-value|private-token|Authorization|private-frame|private-script|private-response|private crash text|http:\/\//i);
  assert.equal(beforeLimit.eventAvailability['Page.loadEventFired'], 'observed');
  assert.equal(beforeLimit.eventAvailability['Network.loadingFailed'], 'observed');
  assert.ok(beforeLimit.events.every((event) => event.phase === 'navigation'));

  trace.beginCleanup();
  emit('Network.loadingFailed', {
    requestId: 'request-main-1', type: 'Document', timestamp: 2.2,
    errorText: 'net::ERR_ABORTED during safe cleanup', canceled: true,
  });
  const cleanupSnapshot = trace.snapshot();
  const cleanupFailure = cleanupSnapshot.events.find((event) => event.eventName === 'Network.loadingFailed' && event.failureClass === 'request-aborted');
  assert.equal(cleanupFailure.phase, 'browser-cleanup');
  for (let index = 0; index < 50; index += 1) {
    emit('Page.frameStartedLoading', { frameId: `overflow-${index}`, timestamp: 3 + index });
  }
  trace.stop();
  const bounded = trace.snapshot();
  assert.ok(bounded.events.length <= 16);
  assert.ok(bounded.droppedEventCount > 0);
  assert.equal(bounded.truncated, true);
  assert.ok(JSON.stringify(bounded).length <= 5200);
});

test('Patient Visit navigation trace marks missing lifecycle and unavailable network evidence explicitly', () => {
  const trace = createPatientVisitNavigationTraceCollector();
  trace.setTarget({ id: 'page-target-2', type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-target-2' });
  trace.setNetworkDomainEnabled(false);
  trace.beginNavigation(inspectPatientVisitNavigationDiagnostic({
    name: 'Page.navigate', id: 12, sentAt: '2026-11-02T04:01:00.000Z', outcome: 'pending', elapsedMs: null,
  }, 1));
  trace.stop();
  const result = trace.snapshot();
  assert.equal(result.captureState, 'ended');
  assert.equal(result.navigationCommand.outcome, 'pending');
  assert.equal(result.eventAvailability['Page.frameNavigated'], 'not-observed');
  assert.equal(result.eventAvailability['Page.loadEventFired'], 'not-observed');
  assert.equal(result.eventAvailability['Network.requestWillBeSent'], 'unavailable');
  assert.equal(result.eventAvailability['Network.responseReceived'], 'unavailable');
  assert.equal(result.networkCorrelation, 'unavailable');
  assert.equal(result.events.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /navigatedSuccessfully|navigationSucceeded|"status":"success"/i);
});

test('Patient Visit process diagnostics distinguish unavailable exit information from confirmed no-exit and exit events', () => {
  const unavailable = snapshotPatientVisitBrowserLifecycle(createPatientVisitBrowserLifecycleTracker(), null);
  assert.equal(unavailable.spawned, null);
  assert.equal(unavailable.exitEventReceived, null);
  assert.equal(unavailable.exitConfirmed, null);
  assert.equal(unavailable.exitConfirmedBeforeProfileCleanup, null);
  assert.equal(unavailable.exitCodeAvailable, false);
  assert.equal(unavailable.exitSignalAvailable, false);

  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  const tracker = createPatientVisitBrowserLifecycleTracker(child);
  child.emit('spawn');
  const running = snapshotPatientVisitBrowserLifecycle(tracker, child);
  assert.equal(running.spawned, true);
  assert.equal(running.exitEventReceived, false);
  assert.equal(running.exitConfirmed, false);
  child.exitCode = 0;
  child.emit('exit', 0, null);
  const exited = snapshotPatientVisitBrowserLifecycle(tracker, child);
  assert.equal(exited.exitEventReceived, true);
  assert.equal(exited.exitConfirmed, true);
  assert.equal(exited.exitCode, 0);
  assert.equal(exited.exitCodeAvailable, true);
  assert.equal(exited.exitSignalAvailable, false);
});

test('browser cleanup reports exit confirmation before profile removal and records unconfirmed termination safely', async () => {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  let terminationCalls = 0;
  child.kill = () => { terminationCalls += 1; };
  const lifecycle = createPatientVisitBrowserLifecycleTracker(child);
  child.emit('spawn');
  const result = await cleanupPatientVisitBrowser({
    browser: child,
    socket: { readyState: 1, close() {} },
    client: { send: async () => { throw new Error('safe simulated close failure'); } },
    lifecycle,
    profile: path.join(os.tmpdir(), 'hms-patient-visit-diagnostic-test-profile'),
  });
  assert.equal(result.completed, false);
  assert.equal(result.removed, false);
  assert.equal(result.removalAttempts, 0);
  assert.equal(terminationCalls, 1);
  const snapshot = snapshotPatientVisitBrowserLifecycle(lifecycle, child);
  assert.equal(snapshot.gracefulShutdownAttempted, true);
  assert.equal(snapshot.terminationRequested, true);
  assert.equal(snapshot.forcedTerminationAttempted, true);
  assert.equal(snapshot.exitConfirmedBeforeProfileCleanup, false);
  assert.equal(snapshot.exitEventReceived, false);
});

test('Patient Visit worker HTTP wrapper observes the profile request and completed response without changing handler behavior', () => {
  let clock = Date.parse('2026-11-02T06:00:00.000Z');
  const diagnostics = createPatientVisitWorkerHttpDiagnostics({ now: () => clock });
  const request = { method: 'get', url: '/patients/synthetic-private-id?token=private-value' };
  const response = new EventEmitter();
  response.statusCode = 200;
  let calls = 0;
  const returnValue = { handled: true };
  const handler = wrapPatientVisitRequestHandler((receivedRequest, receivedResponse) => {
    calls++;
    assert.equal(receivedRequest, request);
    assert.equal(receivedResponse, response);
    return returnValue;
  }, diagnostics);

  assert.equal(handler(request, response), returnValue);
  assert.equal(calls, 1);
  assert.equal(diagnostics.snapshot().events[0].outcome, 'pending');
  clock += 37;
  response.emit('finish');
  const snapshot = diagnostics.snapshot();
  assert.equal(snapshot.requestObservation, 'observed');
  assert.deepEqual(snapshot.events[0], {
    routeLabel: 'patient-profile-route',
    method: 'GET',
    routePatternMatched: true,
    requestReceivedAt: '2026-11-02T06:00:00.000Z',
    responseStatusCode: 200,
    responseFinishedAt: '2026-11-02T06:00:00.037Z',
    responseClosedAt: null,
    elapsedMs: 37,
    outcome: 'completed',
    responseCompleted: true,
    pendingAtWorkerShutdown: false,
  });
  const normalized = normalizePatientVisitWorkerHttpDiagnostics(snapshot);
  assert.equal(normalized.events[0].responseStatusCode, 200);
  assert.doesNotMatch(JSON.stringify(snapshot), /synthetic-private-id|private-value|token/);
});

test('Patient Visit worker distinguishes premature response close from normal finish', () => {
  let clock = 1000;
  const diagnostics = createPatientVisitWorkerHttpDiagnostics({ now: () => clock });
  const closedResponse = new EventEmitter();
  closedResponse.statusCode = 503;
  diagnostics.observe({ method: 'GET', url: '/patients/record-one' }, closedResponse);
  clock += 9;
  closedResponse.emit('close');

  const finishedResponse = new EventEmitter();
  finishedResponse.statusCode = 200;
  diagnostics.observe({ method: 'GET', url: '/patients/record-two' }, finishedResponse);
  clock += 11;
  finishedResponse.emit('finish');
  finishedResponse.emit('close');

  const events = diagnostics.snapshot().events;
  assert.equal(events[0].outcome, 'closed-before-finish');
  assert.equal(events[0].responseCompleted, false);
  assert.equal(events[0].responseClosedAt, '1970-01-01T00:00:01.009Z');
  assert.equal(events[0].responseFinishedAt, null);
  assert.equal(events[1].outcome, 'completed');
  assert.equal(events[1].responseCompleted, true);
  assert.equal(events[1].responseClosedAt, null);
});

test('Patient Visit worker preserves pending-at-shutdown evidence even if the response later finishes', () => {
  const diagnostics = createPatientVisitWorkerHttpDiagnostics({ now: () => 2000 });
  const response = new EventEmitter();
  response.statusCode = 200;
  diagnostics.observe({ method: 'GET', url: '/patients/record-pending' }, response);
  diagnostics.markWorkerShutdown();
  let snapshot = diagnostics.snapshot();
  assert.equal(snapshot.events[0].outcome, 'pending-at-worker-shutdown');
  assert.equal(snapshot.events[0].responseCompleted, null);
  assert.equal(snapshot.events[0].responseStatusCode, 200);
  assert.equal(snapshot.events[0].pendingAtWorkerShutdown, true);

  response.emit('finish');
  snapshot = diagnostics.snapshot();
  assert.equal(snapshot.events[0].outcome, 'completed');
  assert.equal(snapshot.events[0].responseCompleted, true);
  assert.equal(snapshot.events[0].pendingAtWorkerShutdown, true);
});

test('Patient Visit worker reports unavailable observations separately from an unobserved route', () => {
  const diagnostics = createPatientVisitWorkerHttpDiagnostics();
  assert.equal(isPatientProfileRequestCandidate({ url: '/appointments?appointmentId=private-id' }), null);
  assert.equal(diagnostics.observe({ method: 'GET', url: '/appointments?appointmentId=private-id' }, new EventEmitter()), false);
  const snapshot = diagnostics.snapshot();
  assert.equal(snapshot.available, true);
  assert.equal(snapshot.requestObservation, 'not-observed');
  assert.deepEqual(snapshot.events, []);
  assert.equal(normalizePatientVisitWorkerHttpDiagnostics(null), null);
  assert.equal(normalizePatientVisitWorkerHttpDiagnostics({ requestObservation: 'unknown' }).requestObservation, 'unavailable');
});

test('Patient Visit worker route matching retains only a fixed label and excludes identifiers and query strings', () => {
  const diagnostics = createPatientVisitWorkerHttpDiagnostics({ now: () => 5000 });
  const first = new EventEmitter();
  diagnostics.observe({ method: 'GET', url: '/patients/secret-patient-id?token=secret-token&private=value' }, first);
  const mismatch = new EventEmitter();
  diagnostics.observe({ method: 'GET', url: '/patients/secret-patient-id/extra?private=value' }, mismatch);
  const snapshot = diagnostics.snapshot();
  assert.equal(isPatientProfileRequestCandidate({ url: '/patients/id' }), true);
  assert.equal(isPatientProfileRequestCandidate({ url: '/patients/id/extra' }), false);
  assert.equal(snapshot.events[0].routeLabel, 'patient-profile-route');
  assert.equal(snapshot.events[0].routePatternMatched, true);
  assert.equal(snapshot.events[1].routePatternMatched, false);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret-patient-id|secret-token|private=value|\/patients\//);
});

test('Patient Visit worker HTTP diagnostics cap event count and serialized size', () => {
  const diagnostics = createPatientVisitWorkerHttpDiagnostics({ now: () => 10000 });
  for (let index = 0; index < 20; index++) {
    diagnostics.observe({ method: 'GET', url: `/patients/record-${index}` }, new EventEmitter());
  }
  const snapshot = diagnostics.snapshot();
  assert.ok(snapshot.events.length <= 8);
  assert.equal(snapshot.events.length + snapshot.droppedEventCount, 20);
  assert.equal(snapshot.truncated, true);
  assert.ok(JSON.stringify(snapshot).length <= 1800);
});

test('CDP reports a late response for a timed-out Page.navigate without retaining its result payload', async () => {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
  const unmatched = [];
  const client = createCdpClient(socket, { timeoutMs: 5, onUnmatchedResponse: (event) => unmatched.push(event) });
  await assert.rejects(client.send('Page.navigate', { url: 'http://127.0.0.1/patients/private-id?token=secret' }), (error) => error.kind === 'timeout');
  socket.emit('message', { data: JSON.stringify({ id: socket.lastSent.id, result: { frameId: 'private-frame', url: 'private-url' } }) });
  assert.deepEqual(unmatched, [{
    commandId: socket.lastSent.id,
    classification: 'late-navigation-result',
    observedAt: unmatched[0].observedAt,
    matchesTimedOutPageNavigate: true,
    webSocketReadyState: 1,
  }]);
  assert.doesNotMatch(JSON.stringify(unmatched), /private-id|token|secret|private-frame|private-url/);
});

test('CDP distinguishes unrelated unmatched normal-result and protocol-error responses', async () => {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
  const collector = createPatientVisitUnmatchedResponseCollector();
  const client = createCdpClient(socket, { onUnmatchedResponse: (event) => collector.record(event) });
  const command = client.send('Page.enable');
  socket.emit('message', { data: JSON.stringify({ id: socket.lastSent.id, result: {} }) });
  await command;
  socket.emit('message', { data: JSON.stringify({ id: 98, error: { code: -32004, message: 'sensitive error text' } }) });
  socket.emit('message', { data: JSON.stringify({ id: 99, result: { body: 'sensitive response' } }) });
  assert.deepEqual(collector.snapshot().events.map(({ commandId, classification, matchesTimedOutPageNavigate, errorCode }) => ({
    commandId, classification, matchesTimedOutPageNavigate, errorCode,
  })), [
    { commandId: 98, classification: 'unmatched-error', matchesTimedOutPageNavigate: false, errorCode: -32004 },
    { commandId: 99, classification: 'unmatched-result', matchesTimedOutPageNavigate: false, errorCode: undefined },
  ]);
  for (let id = 100; id < 110; id++) socket.emit('message', { data: JSON.stringify({ id, result: { body: 'sensitive response' } }) });
  const bounded = collector.snapshot();
  assert.equal(bounded.events.length, 8);
  assert.equal(bounded.droppedEventCount, 4);
  assert.equal(bounded.truncated, true);
  assert.ok(JSON.stringify(bounded).length <= 1500);
  assert.doesNotMatch(JSON.stringify(bounded), /sensitive error text|sensitive response|body/);
});

test('CDP identifies malformed and unidentifiable messages without retaining payloads', () => {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = () => {};
  const unmatched = [];
  createCdpClient(socket, { onUnmatchedResponse: (event) => unmatched.push(event) });
  socket.emit('message', { data: '{not-json private-value}' });
  socket.emit('message', { data: JSON.stringify({ id: 'not-numeric', result: { token: 'secret' } }) });
  socket.emit('message', { data: JSON.stringify({ privatePayload: 'sensitive' }) });
  assert.deepEqual(unmatched.map((event) => event.classification), [
    'malformed-json', 'unidentifiable-response-id', 'unidentifiable-message',
  ]);
  assert.ok(unmatched.every((event) => event.commandId === null && event.matchesTimedOutPageNavigate === null));
  assert.doesNotMatch(JSON.stringify(unmatched), /private-value|not-numeric|secret|sensitive/);
});

test('CDP unmatched-response diagnostic callback failures do not change command behavior', async () => {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = (payload) => { socket.lastSent = JSON.parse(payload); };
  const client = createCdpClient(socket, { onUnmatchedResponse: () => { throw new Error('diagnostic callback failed'); } });
  const command = client.send('Page.enable');
  socket.emit('message', { data: JSON.stringify({ id: socket.lastSent.id, result: { enabled: true } }) });
  assert.deepEqual(await command, { enabled: true });
  assert.doesNotThrow(() => socket.emit('message', { data: JSON.stringify({ id: 700, result: {} }) }));
});
