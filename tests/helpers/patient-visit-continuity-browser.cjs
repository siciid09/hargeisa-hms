/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanupEmergencyBrowserProfile } = require('./emergency-browser-cleanup.cjs');
const { createCdpClient } = require('./emergency-cdp-client.cjs');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

function inspectPatientVisitProfileReadiness(snapshot) {
  const value = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const checks = {
    patientProfileMatches: value.patient === true,
    bookedAppointmentShown: value.appointment === true,
    plannedEncounterShown: value.encounter === true,
    verifiedLabResultShown: value.lab === true && value.finalResult === true,
    readOnlyIdentityAndPermissions: value.identity === true,
    readOnlyShellIdentity: value.shellIdentity === true,
    readOnlyControlsHidden: value.controlsHidden === true,
  };
  const missingChecks = Object.keys(checks).filter((name) => checks[name] !== true);
  return { checks, missingChecks, ready: missingChecks.length === 0 };
}

function inspectPatientVisitProfileTimeout(snapshot, lastEvaluationError) {
  const readiness = inspectPatientVisitProfileReadiness(snapshot);
  return {
    profileReadiness: { status: 'timeout', ...readiness },
    failure: lastEvaluationError
      ? inspectPatientVisitBrowserFailure('patient-profile-navigation', lastEvaluationError, readiness.missingChecks)
      : {
        stage: 'patient-profile-readiness',
        code: 'profile-readiness-timeout',
        missingChecks: readiness.missingChecks,
      },
  };
}

function resolvePatientVisitProfileOutcome(profileReady, snapshot, lastEvaluationError) {
  if (profileReady) {
    const readiness = profileReady.readiness || inspectPatientVisitProfileReadiness(snapshot);
    return { profileReadiness: { status: 'ready', ...readiness } };
  }
  return inspectPatientVisitProfileTimeout(snapshot, lastEvaluationError);
}

const SAFE_BROWSER_STAGES = new Set([
  'browser-start',
  'browser-spawn',
  'patient-profile-navigation',
  'appointment-navigation',
  'encounter-navigation',
  'laboratory-navigation',
  'foreign-patient-isolation',
]);
const SAFE_BROWSER_FAILURE_CODES = new Set([
  'devtools-unavailable',
  'browser-spawn-failed',
  'invalid-devtools-port',
  'devtools-version-unavailable',
  'browser-target-unavailable',
  'devtools-websocket-error',
  'patient-profile-navigation-failed',
]);
const SAFE_BROWSER_ERROR_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError',
  'AggregateError', 'DOMException', 'AbortError', 'TimeoutError',
]);
const SAFE_NATIVE_BROWSER_ERROR_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN',
  'ERR_INVALID_URL', 'ERR_NETWORK', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_RESET',
]);
const SAFE_CDP_ERROR_CODES = Object.freeze({
  timeout: 'CDP_TIMEOUT',
  'socket-closed': 'CDP_SOCKET_CLOSED',
  'socket-error': 'CDP_SOCKET_ERROR',
  'cdp-error': 'CDP_PROTOCOL_ERROR',
});

const SAFE_NAVIGATION_OUTCOMES = new Set([
  'pending', 'response', 'cdp-error', 'timeout', 'socket-closed', 'socket-error',
]);

function navigationTimestamp(value) {
  if (typeof value !== 'string') return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function inspectPatientVisitNavigationDiagnostic(command, webSocketReadyState) {
  if (!command || typeof command !== 'object'
    || (command.name !== 'Page.navigate' && command.commandName !== 'Page.navigate')) return null;
  const diagnostic = {
    commandName: command.name === 'Page.navigate' || command.commandName === 'Page.navigate' ? 'Page.navigate' : null,
    commandId: Number.isSafeInteger(command.id ?? command.commandId) && (command.id ?? command.commandId) > 0
      ? command.id ?? command.commandId
      : null,
    sentAt: navigationTimestamp(command.sentAt),
    responseAt: navigationTimestamp(command.responseAt),
    failureAt: navigationTimestamp(command.failureAt),
    outcome: SAFE_NAVIGATION_OUTCOMES.has(command.outcome) ? command.outcome : 'unknown',
    elapsedMs: Number.isFinite(command.elapsedMs) && command.elapsedMs >= 0
      ? Math.min(120000, Math.floor(command.elapsedMs))
      : null,
    webSocketReadyState: Number.isInteger(webSocketReadyState) && webSocketReadyState >= 0 && webSocketReadyState <= 3
      ? webSocketReadyState
      : null,
  };
  const protocolCode = command.error?.code ?? command.protocolCode;
  if (Number.isSafeInteger(protocolCode) && protocolCode >= -99999 && protocolCode <= 99999) {
    diagnostic.protocolCode = protocolCode;
  }
  return diagnostic;
}

const PATIENT_VISIT_NAVIGATION_EVENTS = Object.freeze([
  'Page.frameStartedLoading',
  'Page.frameNavigated',
  'Page.loadEventFired',
  'Inspector.targetCrashed',
  'Network.requestWillBeSent',
  'Network.responseReceived',
  'Network.loadingFailed',
]);
const MAX_PATIENT_VISIT_NAVIGATION_EVENTS = 16;
const MAX_PATIENT_VISIT_NAVIGATION_DIAGNOSTIC_CHARS = 5200;
const MAX_CDP_ID_LENGTH = 80;
const MAX_UNMATCHED_CDP_RESPONSES = 8;
const MAX_UNMATCHED_CDP_DIAGNOSTIC_CHARS = 1500;
const UNMATCHED_CDP_CLASSIFICATIONS = new Set([
  'late-navigation-error',
  'late-navigation-result',
  'unmatched-error',
  'unmatched-result',
  'malformed-json',
  'unidentifiable-response-id',
  'unidentifiable-message',
]);

function boundedCdpId(value) {
  if (typeof value !== 'string' || !value) return null;
  const bounded = value.slice(0, MAX_CDP_ID_LENGTH);
  return /^[A-Za-z0-9._:-]+$/.test(bounded) ? bounded : null;
}

function inspectPatientVisitTargetMetadata(target) {
  const rawId = typeof target?.id === 'string' ? target.id : null;
  const targetId = boundedCdpId(rawId);
  const rawType = typeof target?.type === 'string' ? target.type : null;
  const knownTypes = new Set(['page', 'browser', 'service_worker', 'shared_worker', 'background_page']);
  const targetType = rawType === null ? null : knownTypes.has(rawType) ? rawType : 'other';
  const webSocketUrl = typeof target?.webSocketDebuggerUrl === 'string' ? target.webSocketDebuggerUrl : '';
  let webSocketUrlValid = false;
  if (webSocketUrl) {
    try {
      const parsed = new URL(webSocketUrl);
      const port = Number(parsed.port);
      webSocketUrlValid = ['ws:', 'wss:'].includes(parsed.protocol)
        && Boolean(parsed.hostname)
        && !parsed.username
        && !parsed.password
        && Number.isInteger(port)
        && port >= 1
        && port <= 65535
        && parsed.pathname.startsWith('/devtools/');
    } catch { /* The raw debugger URL is never retained. */ }
  }
  return {
    targetType,
    targetId,
    targetIdExists: Boolean(rawId),
    targetIsPage: rawType === null ? null : rawType === 'page',
    webSocketUrlPresent: Boolean(webSocketUrl),
    webSocketUrlValid,
  };
}

function classifyPatientVisitNetworkFailure(value) {
  const text = typeof value === 'string' ? value.toLowerCase() : '';
  if (/err_name_not_resolved|err_dns/.test(text)) return 'dns-failure';
  if (/err_connection_refused/.test(text)) return 'connection-refused';
  if (/err_connection_reset/.test(text)) return 'connection-reset';
  if (/err_timed_out|err_connection_timed_out/.test(text)) return 'network-timeout';
  if (/err_aborted/.test(text)) return 'request-aborted';
  if (/blocked_by_client|blocked-by-client/.test(text)) return 'blocked';
  return 'other';
}

function protocolTimestamp(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1e12
    ? Math.round(value * 1000000) / 1000000
    : null;
}

function safeHttpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

function createPatientVisitNavigationTraceCollector({ now = () => Date.now() } = {}) {
  let target = null;
  let navigationCommand = null;
  let navigationCommandId = null;
  let mainFrameId = null;
  let mainFrameKnown = false;
  let networkDomainEnabled = null;
  let captureState = 'not-started';
  let capturePhase = 'navigation';
  let droppedEventCount = 0;
  const events = [];
  const observedEventNames = new Set();
  const networkRequestIds = new Set();

  function captureEvent(name, protoTime = null, fields = {}) {
    if (events.length >= MAX_PATIENT_VISIT_NAVIGATION_EVENTS) {
      events.shift();
      droppedEventCount += 1;
    }
    const at = now();
    const event = {
      eventName: name,
      navigationCommandId,
      phase: capturePhase,
      observedAt: new Date(at).toISOString(),
      protocolTimestamp: protocolTimestamp(protoTime),
      ...fields,
    };
    events.push(event);
    observedEventNames.add(name);
  }

  function handleProtocolEvent(message) {
    if (captureState !== 'capturing' || !message || typeof message.method !== 'string') return;
    // Events on an attached child session are not from this page-target socket.
    if (message.sessionId !== undefined && message.sessionId !== null) return;
    if (message.targetId !== undefined && message.targetId !== null
      && boundedCdpId(message.targetId) !== target?.targetId) return;
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    const name = message.method;

    if (name === 'Page.frameStartedLoading') {
      const frameId = boundedCdpId(params.frameId);
      captureEvent(name, params.timestamp, {
        frameId,
        mainFrame: mainFrameKnown && frameId ? frameId === mainFrameId : null,
      });
      return;
    }
    if (name === 'Page.frameNavigated') {
      const frame = params.frame && typeof params.frame === 'object' ? params.frame : {};
      const frameId = boundedCdpId(frame.id);
      const isMainFrame = Boolean(frameId) && (!frame.parentId || frameId === mainFrameId);
      if (isMainFrame && frameId) {
        mainFrameId = frameId;
        mainFrameKnown = true;
      }
      captureEvent(name, params.timestamp, {
        frameId,
        loaderId: boundedCdpId(frame.loaderId),
        mainFrame: frameId ? isMainFrame : null,
      });
      return;
    }
    if (name === 'Page.loadEventFired') {
      captureEvent(name, params.timestamp, { mainFrame: true });
      return;
    }
    if (name === 'Inspector.targetCrashed') {
      const status = typeof params.status === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(params.status)
        ? params.status
        : null;
      captureEvent(name, params.timestamp, {
        mainFrame: null,
        ...(status ? { crashStatus: status } : {}),
        ...(Number.isSafeInteger(params.errorCode) && Math.abs(params.errorCode) <= 99999
          ? { crashCode: params.errorCode }
          : {}),
      });
      return;
    }
    if (name === 'Network.requestWillBeSent') {
      const requestId = boundedCdpId(params.requestId);
      if (!mainFrameKnown || params.frameId !== mainFrameId || params.type !== 'Document' || !requestId) return;
      if (networkRequestIds.size < MAX_PATIENT_VISIT_NAVIGATION_EVENTS * 2) networkRequestIds.add(requestId);
      const method = typeof params.request?.method === 'string' && /^[A-Za-z]{1,12}$/.test(params.request.method)
        ? params.request.method.toUpperCase()
        : 'OTHER';
      captureEvent(name, params.timestamp, {
        routeLabel: 'patient-profile-route',
        requestId,
        method,
        resourceType: 'Document',
        mainFrame: true,
        ...(safeHttpStatus(params.redirectResponse?.status) !== null
          ? { redirectStatus: safeHttpStatus(params.redirectResponse.status) }
          : {}),
      });
      return;
    }
    if (name === 'Network.responseReceived') {
      const requestId = boundedCdpId(params.requestId);
      if (!mainFrameKnown || params.frameId !== mainFrameId || params.type !== 'Document'
        || !requestId || !networkRequestIds.has(requestId)) return;
      const response = params.response && typeof params.response === 'object' ? params.response : {};
      captureEvent(name, params.timestamp, {
        routeLabel: 'patient-profile-route',
        requestId,
        resourceType: 'Document',
        mainFrame: true,
        status: safeHttpStatus(response.status),
        fromDiskCache: typeof response.fromDiskCache === 'boolean' ? response.fromDiskCache : null,
        fromServiceWorker: typeof response.fromServiceWorker === 'boolean' ? response.fromServiceWorker : null,
      });
      return;
    }
    if (name === 'Network.loadingFailed') {
      const requestId = boundedCdpId(params.requestId);
      if (!requestId || !networkRequestIds.has(requestId)) return;
      captureEvent(name, params.timestamp, {
        routeLabel: 'patient-profile-route',
        requestId,
        resourceType: 'Document',
        mainFrame: true,
        failureClass: classifyPatientVisitNetworkFailure(params.errorText),
        canceled: typeof params.canceled === 'boolean' ? params.canceled : null,
      });
    }
  }

  function availability(name) {
    if (captureState === 'not-started') return 'not-captured';
    if (name.startsWith('Network.') && networkDomainEnabled !== true) return 'unavailable';
    if (name.startsWith('Network.') && !mainFrameKnown) return 'unavailable';
    if (observedEventNames.has(name)) return 'observed';
    return captureState === 'capturing' ? 'not-yet-observed' : 'not-observed';
  }

  function makeSnapshot(eventList = events, snapshotDroppedEventCount = 0) {
    return {
      target,
      navigationCommandId,
      navigationCommand,
      captureState,
      capturePhase,
      mainFrameId: mainFrameKnown ? mainFrameId : null,
      mainFrameIdAvailable: mainFrameKnown,
      networkDomainEnabled,
      networkCorrelation: networkDomainEnabled !== true
        ? 'unavailable'
        : mainFrameKnown ? 'main-frame-correlated' : 'main-frame-unavailable',
      eventAvailability: Object.fromEntries(PATIENT_VISIT_NAVIGATION_EVENTS.map((name) => [name, availability(name)])),
      events: [...eventList],
      droppedEventCount: droppedEventCount + snapshotDroppedEventCount,
      truncated: droppedEventCount + snapshotDroppedEventCount > 0,
    };
  }

  function snapshot() {
    const outputEvents = [...events];
    let snapshotDroppedEventCount = 0;
    let result = makeSnapshot(outputEvents, snapshotDroppedEventCount);
    while (JSON.stringify(result).length > MAX_PATIENT_VISIT_NAVIGATION_DIAGNOSTIC_CHARS && result.events.length > 0) {
      result.events.shift();
      snapshotDroppedEventCount += 1;
      result = makeSnapshot(result.events, snapshotDroppedEventCount);
    }
    return result;
  }

  return {
    setTarget(value) { target = inspectPatientVisitTargetMetadata(value); },
    setMainFrameId(value) {
      const safeId = boundedCdpId(value);
      if (safeId) { mainFrameId = safeId; mainFrameKnown = true; }
    },
    setNetworkDomainEnabled(value) { networkDomainEnabled = typeof value === 'boolean' ? value : null; },
    beginNavigation(command) {
      if (captureState !== 'not-started' || !Number.isSafeInteger(command?.commandId) || command.commandId < 1) return;
      navigationCommandId = command.commandId;
      navigationCommand = command;
      captureState = 'capturing';
    },
    updateNavigation(command) {
      if (navigationCommandId !== null && command?.commandId === navigationCommandId) navigationCommand = command;
    },
    handleProtocolEvent,
    beginCleanup() { if (captureState === 'capturing') capturePhase = 'browser-cleanup'; },
    stop() { if (captureState === 'capturing') captureState = 'ended'; },
    snapshot,
  };
}

function createPatientVisitUnmatchedResponseCollector() {
  const events = [];
  let droppedEventCount = 0;
  let observed = false;

  function record(value) {
    observed = true;
    if (!value || typeof value !== 'object') return;
    const commandId = Number.isSafeInteger(value.commandId) && value.commandId > 0 ? value.commandId : null;
    const parsedTime = typeof value.observedAt === 'string' ? Date.parse(value.observedAt) : NaN;
    const event = {
      commandId,
      classification: UNMATCHED_CDP_CLASSIFICATIONS.has(value.classification) ? value.classification : 'unidentifiable-message',
      observedAt: Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : null,
      webSocketReadyState: Number.isInteger(value.webSocketReadyState) && value.webSocketReadyState >= 0 && value.webSocketReadyState <= 3
        ? value.webSocketReadyState
        : null,
      matchesTimedOutPageNavigate: typeof value.matchesTimedOutPageNavigate === 'boolean'
        ? value.matchesTimedOutPageNavigate
        : null,
      ...(Number.isSafeInteger(value.errorCode) && Math.abs(value.errorCode) <= 99999
        ? { errorCode: value.errorCode }
        : {}),
    };
    if (events.length < MAX_UNMATCHED_CDP_RESPONSES) events.push(event);
    else droppedEventCount = Math.min(9999, droppedEventCount + 1);
  }

  function snapshot() {
    const result = {
      available: true,
      observation: observed ? 'observed' : 'not-observed',
      events: [...events],
      droppedEventCount,
      truncated: droppedEventCount > 0,
    };
    while (JSON.stringify(result).length > MAX_UNMATCHED_CDP_DIAGNOSTIC_CHARS && result.events.length) {
      result.events.shift();
      result.droppedEventCount = Math.min(9999, result.droppedEventCount + 1);
      result.truncated = true;
    }
    return result;
  }

  return { record, snapshot };
}

function patientVisitLifecycleTimestamp(state) {
  try {
    const value = state?.now?.();
    return Number.isFinite(value) && value >= 0 ? new Date(value).toISOString() : null;
  } catch { return null; }
}

function createPatientVisitBrowserLifecycleTracker(child = null, { now = () => Date.now() } = {}) {
  const state = {
    now,
    spawned: null,
    exitEventReceived: null,
    exitEventCode: null,
    exitEventSignal: null,
    gracefulShutdownAttempted: false,
    terminationRequested: false,
    forcedTerminationAttempted: false,
    exitConfirmedBeforeProfileCleanup: null,
    browserCleanupStartedAt: null,
    browserCloseCommandSentAt: null,
    browserCloseCommandCompletedAt: null,
    browserConnectionClosedAt: null,
  };
  if (child && typeof child.once === 'function') {
    child.once('spawn', () => {
      state.spawned = true;
      state.exitEventReceived = false;
    });
    child.once('error', () => {
      if (state.spawned === null) state.spawned = false;
    });
    child.once('exit', (code, signal) => {
      if (state.spawned === null) state.spawned = true;
      state.exitEventReceived = true;
      state.exitEventCode = Number.isInteger(code) ? code : null;
      state.exitEventSignal = typeof signal === 'string' && /^SIG[A-Z0-9]+$/.test(signal) ? signal : null;
    });
  }
  return state;
}

function snapshotPatientVisitBrowserLifecycle(state, child) {
  const hasChild = Boolean(child);
  const exitCodeAvailable = hasChild && Number.isInteger(child.exitCode);
  const exitSignalAvailable = hasChild && typeof child.signalCode === 'string'
    && /^SIG[A-Z0-9]+$/.test(child.signalCode);
  return {
    spawned: state?.spawned ?? null,
    exitEventReceived: state?.exitEventReceived ?? null,
    exitCode: exitCodeAvailable ? child.exitCode : (state?.exitEventReceived ? state.exitEventCode : null),
    exitCodeAvailable: exitCodeAvailable || Boolean(state?.exitEventReceived && Number.isInteger(state.exitEventCode)),
    exitSignal: exitSignalAvailable ? child.signalCode : (state?.exitEventReceived ? state.exitEventSignal : null),
    exitSignalAvailable: exitSignalAvailable || Boolean(state?.exitEventReceived && state.exitEventSignal),
    exitConfirmed: hasChild
      ? child.exitCode !== null && child.exitCode !== undefined
        || child.signalCode !== null && child.signalCode !== undefined
        || state?.exitEventReceived === true
      : null,
    gracefulShutdownAttempted: state?.gracefulShutdownAttempted ?? false,
    terminationRequested: state?.terminationRequested ?? false,
    forcedTerminationAttempted: state?.forcedTerminationAttempted ?? false,
    exitConfirmedBeforeProfileCleanup: state?.exitConfirmedBeforeProfileCleanup ?? null,
    browserCleanupStartedAt: safeLifecycleTimestamp(state?.browserCleanupStartedAt),
    browserCloseCommandSentAt: safeLifecycleTimestamp(state?.browserCloseCommandSentAt),
    browserCloseCommandCompletedAt: safeLifecycleTimestamp(state?.browserCloseCommandCompletedAt),
    browserConnectionClosedAt: safeLifecycleTimestamp(state?.browserConnectionClosedAt),
  };
}

function safeLifecycleTimestamp(value) {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function summarizePatientVisitResponseCloseTiming(httpDiagnostics, browserLifecycle) {
  const httpEvents = Array.isArray(httpDiagnostics?.events) ? httpDiagnostics.events.slice(0, 8) : null;
  if (!httpDiagnostics || httpDiagnostics.available !== true || !httpEvents) {
    return { available: false, comparisons: [] };
  }
  const browserCloseAt = safeLifecycleTimestamp(browserLifecycle?.browserCloseCommandSentAt);
  const browserCloseMs = browserCloseAt ? Date.parse(browserCloseAt) : null;
  return {
    available: true,
    comparisons: httpEvents.map((event, index) => {
      const responseClosedAt = safeLifecycleTimestamp(event?.responseClosedAt);
      const responseCloseMs = responseClosedAt ? Date.parse(responseClosedAt) : null;
      const relation = responseCloseMs === null || browserCloseMs === null
        ? 'unavailable'
        : responseCloseMs < browserCloseMs ? 'before-browser-close'
          : responseCloseMs > browserCloseMs ? 'after-browser-close' : 'same-timestamp';
      return {
        eventIndex: index,
        responseClosedObserved: responseCloseMs !== null,
        browserCloseCommandObserved: browserCloseMs !== null,
        relation,
        causalAssessment: 'undetermined',
      };
    }),
  };
}

function observePatientVisitBrowserSocketClose(socket, lifecycle) {
  if (!socket || !lifecycle) return false;
  const record = () => {
    if (!lifecycle.browserConnectionClosedAt) {
      lifecycle.browserConnectionClosedAt = patientVisitLifecycleTimestamp(lifecycle);
    }
  };
  if (typeof socket.addEventListener === 'function') {
    socket.addEventListener('close', record, { once: true });
    return true;
  }
  if (typeof socket.once === 'function') {
    socket.once('close', record);
    return true;
  }
  return false;
}

async function cleanupPatientVisitBrowser({ browser, socket, client, profile, lifecycle, removeProfile }) {
  if (lifecycle) lifecycle.browserCleanupStartedAt = patientVisitLifecycleTimestamp(lifecycle);
  return cleanupEmergencyBrowserProfile({
    browser,
    socket,
    closeBrowser: () => {
      lifecycle.gracefulShutdownAttempted = true;
      if (typeof client?.send !== 'function') return undefined;
      lifecycle.browserCloseCommandSentAt = patientVisitLifecycleTimestamp(lifecycle);
      let closeResult;
      try { closeResult = client.send('Browser.close'); } catch (error) {
        lifecycle.browserCloseCommandCompletedAt = patientVisitLifecycleTimestamp(lifecycle);
        throw error;
      }
      return Promise.resolve(closeResult).then((result) => {
        lifecycle.browserCloseCommandCompletedAt = patientVisitLifecycleTimestamp(lifecycle);
        return result;
      }, (error) => {
        lifecycle.browserCloseCommandCompletedAt = patientVisitLifecycleTimestamp(lifecycle);
        throw error;
      });
    },
    terminate: (child) => {
      lifecycle.terminationRequested = true;
      lifecycle.forcedTerminationAttempted = true;
      return child.kill();
    },
    onExitConfirmation: (confirmed) => {
      lifecycle.exitConfirmedBeforeProfileCleanup = confirmed;
    },
    ...(removeProfile ? { removeProfile } : {}),
    profile,
  });
}

function inspectPatientVisitBrowserFailure(stage, error, missingChecks, navigationCommand) {
  const knownStage = SAFE_BROWSER_STAGES.has(stage) ? stage : 'browser-start';
  const knownFailureCode = SAFE_BROWSER_FAILURE_CODES.has(error?.message) ? error.message : 'browser-verification-error';
  const errorName = SAFE_BROWSER_ERROR_NAMES.has(error?.name) ? error.name : 'Error';
  const cdpErrorCode = Object.hasOwn(SAFE_CDP_ERROR_CODES, error?.kind) ? SAFE_CDP_ERROR_CODES[error.kind] : null;
  const errorCode = cdpErrorCode
    || (error?.code === 'BROWSER_EVALUATION_FAILED' || SAFE_NATIVE_BROWSER_ERROR_CODES.has(error?.code)
      ? error.code
      : 'BROWSER_VERIFICATION_ERROR');
  const diagnostic = {
    stage: knownStage,
    code: knownFailureCode,
    errorName,
    errorCode,
  };
  if (cdpErrorCode) diagnostic.cdpKind = error.kind;
  const navigationDiagnostic = inspectPatientVisitNavigationDiagnostic(
    navigationCommand,
    navigationCommand?.webSocketReadyState,
  );
  if (navigationDiagnostic) diagnostic.navigationDiagnostic = navigationDiagnostic;
  if (error?.kind === 'cdp-error' && Number.isSafeInteger(error?.diagnostic?.code)) {
    diagnostic.protocolCode = Math.max(-99999, Math.min(99999, error.diagnostic.code));
  }
  if (Array.isArray(missingChecks)) {
    diagnostic.missingChecks = missingChecks.filter((name) => typeof name === 'string' && /^[a-zA-Z]+$/.test(name)).slice(0, 10);
  }
  return diagnostic;
}

function readPatientVisitRuntimeEvaluation(response) {
  if (response?.exceptionDetails) {
    const error = new Error('Browser evaluation failed.');
    error.code = 'BROWSER_EVALUATION_FAILED';
    throw error;
  }
  return response?.result?.value;
}

function requirePatientVisitNavigationAcknowledgement(response) {
  if (response?.errorText) throw new Error('patient-profile-navigation-failed');
  return true;
}

async function waitForPatientVisitBrowserCondition(predicate, {
  timeoutMs = 20000,
  pollIntervalMs = 150,
  propagateLastError = false,
} = {}) {
  const end = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < end) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  if (propagateLastError && lastError) throw lastError;
  return null;
}

async function verifyPatientVisitContinuityInBrowser({ base, token, expected, now = () => Date.now() }) {
  const profile = path.join(os.tmpdir(), `hms-patient-visit-${crypto.randomUUID()}`);
  const checks = {
    patientProfileMatches: false,
    bookedAppointmentShown: false,
    appointmentNavigationTargetsRecord: false,
    plannedEncounterShown: false,
    encounterNavigationTargetsRecord: false,
    verifiedLabResultShown: false,
    labNavigationTargetsRecord: false,
    readOnlyIdentityAndPermissions: false,
    readOnlyShellIdentity: false,
    readOnlyControlsHidden: false,
    foreignOrganizationPatientNotShown: false,
  };
  let browser;
  let socket;
  let client;
  let browserLifecycle = createPatientVisitBrowserLifecycleTracker(null, { now });
  let navigationDiagnostic = null;
  const navigationTrace = createPatientVisitNavigationTraceCollector();
  const unmatchedCdpResponses = createPatientVisitUnmatchedResponseCollector();
  let stage = 'browser-start';
  let failure;
  let profileReadiness = {
    status: 'not-started',
    ...inspectPatientVisitProfileReadiness(null),
  };
  let latestProfileSnapshot = null;
  let spawnError = false;
  let profileCleanup = { completed: false, removed: false, removalAttempts: 0 };
  const waitFor = (predicate, timeoutMs = 20000, options = {}) => waitForPatientVisitBrowserCondition(
    predicate,
    { timeoutMs, ...options },
  );
  const evaluate = async (expression) => {
    const response = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return readPatientVisitRuntimeEvaluation(response);
  };
  const navigate = async (url) => {
    const response = await client.send('Page.navigate', { url });
    return !response?.errorText;
  };

  try {
    stage = 'browser-spawn';
    browser = spawn(EDGE, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--remote-allow-origins=*',
      `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    browserLifecycle = createPatientVisitBrowserLifecycleTracker(browser, { now });
    browser.once('error', () => { spawnError = true; });
    const activePortFile = path.join(profile, 'DevToolsActivePort');
    if (!await waitFor(() => spawnError || fs.existsSync(activePortFile), 15000)) throw new Error('devtools-unavailable');
    if (spawnError) throw new Error('browser-spawn-failed');
    const debuggingPort = Number(fs.readFileSync(activePortFile, 'utf8').split(/\r?\n/)[0]);
    if (!Number.isInteger(debuggingPort) || debuggingPort < 1 || debuggingPort > 65535) throw new Error('invalid-devtools-port');
    const version = await fetch(`http://127.0.0.1:${debuggingPort}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!version.ok) throw new Error('devtools-version-unavailable');
    const targetResponse = await fetch(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(1500) });
    if (!targetResponse.ok) throw new Error('browser-target-unavailable');
    const target = await targetResponse.json();
    navigationTrace.setTarget(target);
    socket = new WebSocket(target.webSocketDebuggerUrl);
    observePatientVisitBrowserSocketClose(socket, browserLifecycle);
    client = createCdpClient(socket, {
      timeoutMs: 3000,
      onNavigationDiagnostic: (command) => {
        navigationDiagnostic = inspectPatientVisitNavigationDiagnostic(command, socket?.readyState);
        if (stage === 'patient-profile-navigation') {
          navigationTrace.beginNavigation(navigationDiagnostic);
          navigationTrace.updateNavigation(navigationDiagnostic);
        }
      },
      onProtocolEvent: (message) => navigationTrace.handleProtocolEvent(message),
      onUnmatchedResponse: (response) => unmatchedCdpResponses.record(response),
    });
    await new Promise((resolve, reject) => {
      if (socket.readyState === 1) { resolve(); return; }
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('devtools-websocket-error')), { once: true });
    });
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const diagnosticSetup = await Promise.allSettled([
      client.send('Network.enable'),
      client.send('Page.getFrameTree'),
    ]);
    navigationTrace.setNetworkDomainEnabled(diagnosticSetup[0].status === 'fulfilled');
    if (diagnosticSetup[1].status === 'fulfilled') {
      navigationTrace.setMainFrameId(diagnosticSetup[1].value?.frameTree?.frame?.id);
    }
    const session = { accessToken: token, expiresAt: Date.now() + 900000, displayName: 'Synthetic Patient Visit Reader' };
    const bootstrap = `if (location.origin === ${JSON.stringify(base)}) sessionStorage.setItem('hms-session', ${JSON.stringify(JSON.stringify(session))});`;
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: bootstrap });

    stage = 'patient-profile-navigation';
    const profileNavigation = await client.send('Page.navigate', {
      url: `${base}/patients/${encodeURIComponent(expected.patientId)}`,
    });
    requirePatientVisitNavigationAcknowledgement(profileNavigation);
    let lastProfileEvaluationError = null;
    const profileReady = await waitFor(async () => {
      try {
        latestProfileSnapshot = await evaluate(`(() => {
      const text = document.body?.innerText || '';
      const hrefFor = (path, key, value) => [...document.querySelectorAll('a[href]')].some((anchor) => {
        const url = new URL(anchor.href);
        return url.pathname === path && url.searchParams.get(key) === value;
      });
      let saved = null; try { saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null'); } catch {}
      const context = fetch('/api/v1/auth/context', { headers: { Authorization: 'Bearer ' + (saved?.accessToken || '') }, cache: 'no-store' }).then(async (response) => {
        let data = null; try { const envelope = await response.json(); data = envelope?.success ? envelope.data : null; } catch {}
        const permissions = Array.isArray(data?.permissions) ? [...data.permissions].sort() : [];
        return response.ok && data?.user?.username === ${JSON.stringify(expected.username)}
          && data?.organizationId === ${JSON.stringify(expected.organizationId)}
          && JSON.stringify(permissions) === ${JSON.stringify(['appointments.read', 'encounters.read', 'lab_results.read', 'patients.read'].sort())};
      });
      const result = {
        patient: text.includes(${JSON.stringify(expected.mrn)}),
        shellIdentity: document.querySelector('.hospital-user-copy strong')?.textContent?.trim() === ${JSON.stringify(expected.username)},
        appointment: hrefFor('/appointments', 'appointmentId', ${JSON.stringify(expected.appointmentId)}),
        encounter: hrefFor('/clinical/' + encodeURIComponent(${JSON.stringify(expected.patientId)}), 'encounterId', ${JSON.stringify(expected.encounterId)}),
        lab: hrefFor('/laboratory', 'resultId', ${JSON.stringify(expected.labResultId)}),
        finalResult: [...document.querySelectorAll('a[href]')].some((anchor) => {
          const url = new URL(anchor.href);
          return url.pathname === '/laboratory' && url.searchParams.get('resultId') === ${JSON.stringify(expected.labResultId)}
            && /\\bfinal\\b/i.test(anchor.innerText);
        }),
        controlsHidden: ![...document.querySelectorAll('a,button')].some((element) => /^(Edit patient|Create patient|Update patient)$/i.test(element.textContent.trim())),
      };
      return Promise.all([context]).then(([identity]) => ({ ...result, identity }));
        })()`);
        lastProfileEvaluationError = null;
      } catch (error) {
        lastProfileEvaluationError = error;
        throw error;
      }
      const readiness = inspectPatientVisitProfileReadiness(latestProfileSnapshot);
      return readiness.ready ? { snapshot: latestProfileSnapshot, readiness } : false;
    });
    const profileOutcome = resolvePatientVisitProfileOutcome(
      profileReady,
      latestProfileSnapshot,
      lastProfileEvaluationError,
    );
    profileReadiness = profileOutcome.profileReadiness;
    if (Object.hasOwn(profileOutcome, 'failure')) failure = profileOutcome.failure;
    Object.assign(checks, profileReadiness.checks);
    navigationTrace.stop();

    stage = 'appointment-navigation';
    const appointmentHref = await evaluate(`(() => [...document.querySelectorAll('a[href]')].find((anchor) => new URL(anchor.href).searchParams.get('appointmentId') === ${JSON.stringify(expected.appointmentId)})?.href || '')()`);
    if (appointmentHref && await navigate(appointmentHref)) {
      checks.appointmentNavigationTargetsRecord = Boolean(await waitFor(() => evaluate(`location.pathname === '/appointments' && new URL(location.href).searchParams.get('appointmentId') === ${JSON.stringify(expected.appointmentId)} && (document.body?.innerText || '').includes(${JSON.stringify(expected.appointmentReference)}) && (document.body?.innerText || '').includes(${JSON.stringify(expected.mrn)})`), 20000, { propagateLastError: true }));
    }

    stage = 'encounter-navigation';
    const encounterHref = await evaluate(`(() => [...document.querySelectorAll('a[href]')].find((anchor) => new URL(anchor.href).searchParams.get('encounterId') === ${JSON.stringify(expected.encounterId)})?.href || '')()`);
    if (encounterHref && await navigate(encounterHref)) {
      checks.encounterNavigationTargetsRecord = Boolean(await waitFor(() => evaluate(`location.pathname === '/clinical/' + encodeURIComponent(${JSON.stringify(expected.patientId)}) && new URL(location.href).searchParams.get('encounterId') === ${JSON.stringify(expected.encounterId)} && (document.body?.innerText || '').includes(${JSON.stringify(expected.encounterNumber)}) && /planned/i.test(document.body?.innerText || '')`), 20000, { propagateLastError: true }));
    }

    stage = 'laboratory-navigation';
    const labHref = await evaluate(`(() => [...document.querySelectorAll('a[href]')].find((anchor) => new URL(anchor.href).searchParams.get('resultId') === ${JSON.stringify(expected.labResultId)})?.href || '')()`);
    if (labHref && await navigate(labHref)) {
      checks.labNavigationTargetsRecord = Boolean(await waitFor(() => evaluate(`location.pathname === '/laboratory' && new URL(location.href).searchParams.get('resultId') === ${JSON.stringify(expected.labResultId)} && (document.body?.innerText || '').includes(${JSON.stringify(expected.labTestName)}) && /\\bfinal\\b/i.test(document.body?.innerText || '')`), 20000, { propagateLastError: true }));
    }

    stage = 'foreign-patient-isolation';
    if (await navigate(`${base}/patients/${encodeURIComponent(expected.foreignPatientId)}`)) {
      checks.foreignOrganizationPatientNotShown = Boolean(await waitFor(() => evaluate(`document.querySelector('main.patients-profile h1')?.innerText === 'Patient record not found' && !(document.body?.innerText || '').includes(${JSON.stringify(expected.foreignMrn)})`), 20000, { propagateLastError: true }));
    }
  } catch (error) {
    failure = inspectPatientVisitBrowserFailure(
      stage,
      error,
      profileReadiness.status === 'timeout' ? profileReadiness.missingChecks : undefined,
      navigationDiagnostic,
    );
  } finally {
    navigationTrace.beginCleanup();
    try {
      const cleanup = await cleanupPatientVisitBrowser({
        browser,
        socket,
        client,
        lifecycle: browserLifecycle,
        profile,
      });
      profileCleanup = {
        completed: cleanup.completed === true,
        removed: cleanup.removed === true,
        removalAttempts: Number.isInteger(cleanup.removalAttempts) ? cleanup.removalAttempts : null,
        ...(cleanup.error?.code ? { errorCode: String(cleanup.error.code).slice(0, 40) } : {}),
      };
    } catch (error) {
      profileCleanup = { completed: false, removed: false, removalAttempts: null, errorCode: String(error?.code || 'unknown').slice(0, 40) };
    }
    navigationTrace.stop();
  }
  return {
    checks,
    failure,
    navigationDiagnostic,
    navigationTrace: navigationTrace.snapshot(),
    unmatchedCdpResponses: unmatchedCdpResponses.snapshot(),
    profileReadiness,
    browserProcess: {
      exitConfirmed: browser ? browser.exitCode !== null || browser.signalCode !== null : null,
      exitCode: browser?.exitCode ?? null,
      exitSignal: browser?.signalCode ?? null,
    },
    browserLifecycle: snapshotPatientVisitBrowserLifecycle(browserLifecycle, browser),
    profileCleanup,
  };
}

module.exports = {
  createPatientVisitBrowserLifecycleTracker,
  snapshotPatientVisitBrowserLifecycle,
  summarizePatientVisitResponseCloseTiming,
  observePatientVisitBrowserSocketClose,
  cleanupPatientVisitBrowser,
  inspectPatientVisitBrowserFailure,
  inspectPatientVisitNavigationDiagnostic,
  inspectPatientVisitTargetMetadata,
  createPatientVisitNavigationTraceCollector,
  createPatientVisitUnmatchedResponseCollector,
  classifyPatientVisitNetworkFailure,
  inspectPatientVisitProfileReadiness,
  inspectPatientVisitProfileTimeout,
  requirePatientVisitNavigationAcknowledgement,
  readPatientVisitRuntimeEvaluation,
  resolvePatientVisitProfileOutcome,
  verifyPatientVisitContinuityInBrowser,
  waitForPatientVisitBrowserCondition,
};
