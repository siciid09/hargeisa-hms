/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const { isPatientProfileRequestCandidate } = require('./patient-visit-worker-http-diagnostics.cjs');

const MAX_EVENTS = 8;
const MAX_DIAGNOSTIC_CHARS = 2000;
const MAX_STACK_FRAMES = 4;
const MAX_COUNTER = 9999;
const REQUEST_ERROR_RECORDER_SYMBOL = 'hms.patient-visit.request-error-recorder';
const REQUEST_ERROR_LIFECYCLE_SYMBOL = 'hms.patient-visit.request-error-lifecycle';
const ROUTE_TYPES = new Set(['render', 'route', 'action', 'proxy']);
const ROUTER_KINDS = new Set(['App Router', 'Pages Router']);

function timestamp(now) {
  try {
    const value = now();
    return Number.isFinite(value) && value >= 0 ? new Date(value).toISOString() : null;
  } catch { return null; }
}

function safeName(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(value) ? value : null;
}

function safeCode(value) {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(value) ? value : null;
}

function safeLineNumber(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 10000000 ? number : null;
}

function safeApplicationFrames(stack) {
  if (typeof stack !== 'string') return null;
  const frameSources = [
    ['patient-profile', /(?:^|[\\/])patient-profile\.tsx?:(\d+):(\d+)\)?\s*$/],
    ['hospital-shell', /(?:^|[\\/])hospital-shell\.tsx?:(\d+):(\d+)\)?\s*$/],
    ['patient-profile-page', /(?:^|[\\/])page\.tsx?:(\d+):(\d+)\)?\s*$/],
    ['patient-radiology-history', /(?:^|[\\/])patient-radiology-history\.tsx?:(\d+):(\d+)\)?\s*$/],
  ];
  const frames = [];
  for (const line of stack.split(/\r?\n/).slice(1, 25)) {
    for (const [source, pattern] of frameSources) {
      const match = pattern.exec(line.trim());
      if (!match) continue;
      const lineNumber = safeLineNumber(match[1]);
      const columnNumber = safeLineNumber(match[2]);
      if (lineNumber !== null && columnNumber !== null) frames.push({ source, line: lineNumber, column: columnNumber });
      break;
    }
    if (frames.length >= MAX_STACK_FRAMES) break;
  }
  return frames.length ? frames : null;
}

function safeRouteType(context) {
  return ROUTE_TYPES.has(context?.routeType) ? context.routeType : null;
}

function safeRouterKind(context) {
  return ROUTER_KINDS.has(context?.routerKind) ? context.routerKind : null;
}

function isPatientProfileRoute(request) {
  return isPatientProfileRequestCandidate({ url: request?.path });
}

function createPatientVisitRequestErrorDiagnostics({ enabled = false, now = () => Date.now() } = {}) {
  const events = [];
  let droppedEventCount = 0;
  const instrumentationLifecycle = {
    recorderEnabled: enabled === true,
    instrumentationModuleLoaded: enabled === true ? false : null,
    callbackInvoked: 0,
    routeFiltered: 0,
    recorded: 0,
    recordingFailed: 0,
  };

  function increment(name) {
    if (!Object.hasOwn(instrumentationLifecycle, name) || name === 'recorderEnabled'
      || name === 'instrumentationModuleLoaded') return;
    instrumentationLifecycle[name] = Math.min(MAX_COUNTER, instrumentationLifecycle[name] + 1);
  }

  function markInstrumentationModuleLoaded() {
    if (enabled !== true) return false;
    instrumentationLifecycle.instrumentationModuleLoaded = true;
    return true;
  }

  function markCallbackInvoked() {
    if (enabled === true) increment('callbackInvoked');
  }

  function recordOutcome(outcome) {
    if (enabled !== true) return false;
    const counter = outcome === 'filtered' ? 'routeFiltered'
      : outcome === 'recorded' ? 'recorded'
        : 'recordingFailed';
    increment(counter);
    return true;
  }

  function record(error, request, context) {
    if (enabled !== true) return 'recording-failed';
    try {
      if (!isPatientProfileRoute(request)) return 'filtered';
      const entry = {
        routeLabel: 'patient-profile-route',
        method: typeof request?.method === 'string' && /^[A-Za-z]{1,12}$/.test(request.method)
          ? request.method.toUpperCase()
          : 'OTHER',
        observedAt: timestamp(now),
        errorName: safeName(error?.name),
        errorCode: safeCode(error?.code),
        stackFrames: safeApplicationFrames(error?.stack),
        routeType: safeRouteType(context),
        routerKind: safeRouterKind(context),
        routeSource: context?.routePath === '/patients/[patientId]' ? 'patient-profile-page' : null,
      };
      if (!entry.observedAt) return 'recording-failed';
      if (events.length < MAX_EVENTS) events.push(entry);
      else {
        droppedEventCount = Math.min(MAX_COUNTER, droppedEventCount + 1);
        return 'recording-failed';
      }
      return 'recorded';
    } catch { return 'recording-failed'; }
  }

  function snapshot() {
    let result = {
      available: enabled === true,
      eventCount: enabled === true ? events.length : 0,
      events: enabled === true ? events.slice() : [],
      droppedEventCount,
      truncated: droppedEventCount > 0,
      instrumentationLifecycle: { ...instrumentationLifecycle },
    };
    while (JSON.stringify(result).length > MAX_DIAGNOSTIC_CHARS && result.events.length) {
      result.events.shift();
      result.droppedEventCount = Math.min(MAX_COUNTER, result.droppedEventCount + 1);
      result.truncated = true;
    }
    result.eventCount = result.events.length;
    return result;
  }

  return {
    enabled: enabled === true,
    instrumentationLifecycle,
    markInstrumentationModuleLoaded,
    markCallbackInvoked,
    record,
    recordOutcome,
    snapshot,
  };
}

function normalizePatientVisitRequestErrorDiagnostics(value) {
  if (!value || typeof value !== 'object') return null;
  const candidates = Array.isArray(value.events) ? value.events.slice(0, MAX_EVENTS) : [];
  const events = candidates.map((event) => ({
    routeLabel: 'patient-profile-route',
    method: typeof event?.method === 'string' && /^[A-Z]{1,12}$/.test(event.method) ? event.method : 'OTHER',
    observedAt: typeof event?.observedAt === 'string' && Number.isFinite(Date.parse(event.observedAt))
      ? new Date(Date.parse(event.observedAt)).toISOString()
      : null,
    errorName: safeName(event?.errorName),
    errorCode: safeCode(event?.errorCode),
    stackFrames: Array.isArray(event?.stackFrames)
      ? event.stackFrames.slice(0, MAX_STACK_FRAMES).map((frame) => ({
        source: ['patient-profile', 'hospital-shell', 'patient-profile-page', 'patient-radiology-history'].includes(frame?.source)
          ? frame.source
          : null,
        line: safeLineNumber(frame?.line),
        column: safeLineNumber(frame?.column),
      })).filter((frame) => frame.source && frame.line !== null && frame.column !== null)
      : null,
    routeType: ROUTE_TYPES.has(event?.routeType) ? event.routeType : null,
    routerKind: ROUTER_KINDS.has(event?.routerKind) ? event.routerKind : null,
    routeSource: event?.routeSource === 'patient-profile-page' ? event.routeSource : null,
  })).filter((event) => event.observedAt);
  let normalized = {
    available: value.available === true,
    eventCount: events.length,
    events,
    droppedEventCount: Number.isSafeInteger(value.droppedEventCount) && value.droppedEventCount >= 0
      ? Math.min(MAX_COUNTER, value.droppedEventCount)
      : 0,
    truncated: value.truncated === true,
    instrumentationLifecycle: normalizeInstrumentationLifecycle(value.instrumentationLifecycle),
  };
  while (JSON.stringify(normalized).length > MAX_DIAGNOSTIC_CHARS && normalized.events.length) {
    normalized.events.shift();
    normalized.eventCount = normalized.events.length;
    normalized.droppedEventCount = Math.min(MAX_COUNTER, normalized.droppedEventCount + 1);
    normalized.truncated = true;
  }
  return normalized;
}

function normalizeInstrumentationLifecycle(value) {
  if (!value || typeof value !== 'object') return null;
  const recorderEnabled = value.recorderEnabled === true;
  const safeCounter = (counter) => Number.isSafeInteger(counter) && counter >= 0
    ? Math.min(MAX_COUNTER, counter)
    : 0;
  return {
    recorderEnabled,
    instrumentationModuleLoaded: recorderEnabled && typeof value.instrumentationModuleLoaded === 'boolean'
      ? value.instrumentationModuleLoaded
      : null,
    callbackInvoked: safeCounter(value.callbackInvoked),
    routeFiltered: safeCounter(value.routeFiltered),
    recorded: safeCounter(value.recorded),
    recordingFailed: safeCounter(value.recordingFailed),
  };
}

module.exports = {
  MAX_DIAGNOSTIC_CHARS,
  MAX_EVENTS,
  REQUEST_ERROR_RECORDER_SYMBOL,
  REQUEST_ERROR_LIFECYCLE_SYMBOL,
  createPatientVisitRequestErrorDiagnostics,
  normalizePatientVisitRequestErrorDiagnostics,
};
