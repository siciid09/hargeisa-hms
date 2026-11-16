'use strict';

const MAX_EVENTS = 8;
const MAX_DIAGNOSTIC_CHARS = 1800;
const MAX_ELAPSED_MS = 120000;
const OUTCOMES = new Set(['pending', 'completed', 'closed-before-finish', 'pending-at-worker-shutdown']);

function isoTimestamp(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  try { return new Date(value).toISOString(); } catch { return null; }
}

function safeMethod(value) {
  return typeof value === 'string' && /^[A-Za-z]{1,12}$/.test(value) ? value.toUpperCase() : 'OTHER';
}

function safeStatusCode(response) {
  return Number.isInteger(response?.statusCode) && response.statusCode >= 100 && response.statusCode <= 599
    ? response.statusCode
    : null;
}

function isPatientProfileRequestCandidate(request) {
  let pathname;
  try {
    const rawUrl = typeof request?.url === 'string' ? request.url : '';
    pathname = new URL(rawUrl, 'http://127.0.0.1').pathname;
  } catch { return null; }
  if (!pathname.startsWith('/patients/')) return null;
  return /^\/patients\/[^/]+\/?$/.test(pathname);
}

function createPatientVisitWorkerHttpDiagnostics({ now = () => Date.now() } = {}) {
  const events = [];
  let droppedEventCount = 0;
  let shutdownMarked = false;

  function observe(request, response) {
    const routePatternMatched = isPatientProfileRequestCandidate(request);
    if (routePatternMatched === null) return false;

    const receivedAtMs = now();
    const event = {
      routeLabel: 'patient-profile-route',
      method: safeMethod(request?.method),
      routePatternMatched,
      requestReceivedAt: isoTimestamp(receivedAtMs),
      responseStatusCode: null,
      responseFinishedAt: null,
      responseClosedAt: null,
      elapsedMs: null,
      outcome: 'pending',
      responseCompleted: null,
      pendingAtWorkerShutdown: shutdownMarked ? true : null,
      _receivedAtMs: receivedAtMs,
      _response: response,
    };
    if (events.length < MAX_EVENTS) events.push(event);
    else droppedEventCount = Math.min(9999, droppedEventCount + 1);

    let terminal = false;
    const finish = () => {
      if (terminal) return;
      terminal = true;
      event.responseStatusCode = safeStatusCode(response);
      event.responseFinishedAt = isoTimestamp(now());
      event.elapsedMs = Math.min(MAX_ELAPSED_MS, Math.max(0, now() - receivedAtMs));
      event.outcome = 'completed';
      event.responseCompleted = true;
      if (event.pendingAtWorkerShutdown === null && shutdownMarked) event.pendingAtWorkerShutdown = true;
      else if (event.pendingAtWorkerShutdown === null) event.pendingAtWorkerShutdown = false;
    };
    const close = () => {
      if (terminal) return;
      terminal = true;
      event.responseStatusCode = safeStatusCode(response);
      event.responseClosedAt = isoTimestamp(now());
      event.elapsedMs = Math.min(MAX_ELAPSED_MS, Math.max(0, now() - receivedAtMs));
      event.outcome = 'closed-before-finish';
      event.responseCompleted = false;
      if (event.pendingAtWorkerShutdown === null && shutdownMarked) event.pendingAtWorkerShutdown = true;
      else if (event.pendingAtWorkerShutdown === null) event.pendingAtWorkerShutdown = false;
    };
    response?.once?.('finish', finish);
    response?.once?.('close', close);
    return true;
  }

  function markWorkerShutdown() {
    shutdownMarked = true;
    for (const event of events) {
      if (event.pendingAtWorkerShutdown === null) event.pendingAtWorkerShutdown = event.outcome === 'pending';
      if (event.outcome === 'pending') event.responseStatusCode = safeStatusCode(event._response);
    }
  }

  function snapshot() {
    const safeEvents = events.map((event) => {
      const outcome = event.outcome === 'pending' && shutdownMarked
        ? 'pending-at-worker-shutdown'
        : event.outcome;
      return {
        routeLabel: event.routeLabel,
        method: event.method,
        routePatternMatched: event.routePatternMatched,
        requestReceivedAt: event.requestReceivedAt,
        responseStatusCode: event.responseStatusCode,
        responseFinishedAt: event.responseFinishedAt,
        responseClosedAt: event.responseClosedAt,
        elapsedMs: event.elapsedMs,
        outcome: OUTCOMES.has(outcome) ? outcome : 'pending',
        responseCompleted: event.responseCompleted,
        pendingAtWorkerShutdown: event.pendingAtWorkerShutdown,
      };
    });
    let result = {
      available: true,
      requestObservation: safeEvents.length ? 'observed' : 'not-observed',
      events: safeEvents,
      droppedEventCount,
      truncated: droppedEventCount > 0,
    };
    while (JSON.stringify(result).length > MAX_DIAGNOSTIC_CHARS && result.events.length) {
      result = {
        ...result,
        events: result.events.slice(1),
        droppedEventCount: Math.min(9999, result.droppedEventCount + 1),
        truncated: true,
      };
    }
    return result;
  }

  return { observe, markWorkerShutdown, snapshot };
}

function wrapPatientVisitRequestHandler(handler, diagnostics) {
  if (typeof handler !== 'function') throw new TypeError('Next request handler must be a function.');
  return function handlePatientVisitRequest(request, response) {
    try { diagnostics?.observe?.(request, response); } catch { /* Diagnostic observation must not alter request handling. */ }
    return handler(request, response);
  };
}

function normalizePatientVisitWorkerHttpDiagnostics(value) {
  if (!value || typeof value !== 'object') return null;
  const events = Array.isArray(value.events) ? value.events.slice(0, MAX_EVENTS).map((event) => {
    const outcome = OUTCOMES.has(event?.outcome) ? event.outcome : null;
    const method = safeMethod(event?.method);
    const elapsedMs = Number.isFinite(event?.elapsedMs) && event.elapsedMs >= 0
      ? Math.min(MAX_ELAPSED_MS, Math.floor(event.elapsedMs))
      : null;
    const status = Number.isInteger(event?.responseStatusCode) && event.responseStatusCode >= 100 && event.responseStatusCode <= 599
      ? event.responseStatusCode
      : null;
    return {
      routeLabel: 'patient-profile-route',
      method,
      routePatternMatched: event?.routePatternMatched === true,
      requestReceivedAt: isoTimestamp(Date.parse(event?.requestReceivedAt)),
      responseStatusCode: status,
      responseFinishedAt: isoTimestamp(Date.parse(event?.responseFinishedAt)),
      responseClosedAt: isoTimestamp(Date.parse(event?.responseClosedAt)),
      elapsedMs,
      outcome,
      responseCompleted: typeof event?.responseCompleted === 'boolean' ? event.responseCompleted : null,
      pendingAtWorkerShutdown: typeof event?.pendingAtWorkerShutdown === 'boolean' ? event.pendingAtWorkerShutdown : null,
    };
  }).filter((event) => event.outcome && event.requestReceivedAt) : [];
    const normalized = {
    available: value.available === true,
    requestObservation: value.available !== true
      ? 'unavailable'
      : value.requestObservation === 'observed' || value.requestObservation === 'not-observed'
      ? value.requestObservation
      : 'unavailable',
    events,
    droppedEventCount: Number.isSafeInteger(value.droppedEventCount) && value.droppedEventCount >= 0
      ? Math.min(9999, value.droppedEventCount)
      : 0,
    truncated: value.truncated === true,
  };
  while (JSON.stringify(normalized).length > MAX_DIAGNOSTIC_CHARS && normalized.events.length) {
    normalized.events.shift();
    normalized.droppedEventCount = Math.min(9999, normalized.droppedEventCount + 1);
    normalized.truncated = true;
  }
  return normalized;
}

module.exports = {
  createPatientVisitWorkerHttpDiagnostics,
  isPatientProfileRequestCandidate,
  normalizePatientVisitWorkerHttpDiagnostics,
  wrapPatientVisitRequestHandler,
};
