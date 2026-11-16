function safeText(value, limit = 300) {
  return String(value ?? '')
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, '$1[redacted]')
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[redacted-url]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+={0,2}/gi, '$1[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted token]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted email]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[redacted id]')
    .replace(/\b(?:patient|client|user)\s*(?:name|id)\s*[:=]\s*[^,;|]+/gi, '[redacted sensitive field]')
    .replace(/\b(?:mrn|medical record(?: number)?)\s*[:=#]?\s*[A-Z0-9-]{4,}/gi, '[redacted identifier]')
    .replace(/\b\d{9,}\b/g, '[redacted number]')
    .replace(/((?:password|passwd|secret|token|authorization|cookie|session|api[-_ ]?key|private[-_ ]?key)\s*[:=]\s*)[^\s;&,]+/gi, '$1[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, limit);
}

function safePagePath(value) {
  const pathOnly = String(value ?? '').split(/[?#]/, 1)[0];
  return safeText(pathOnly, 240);
}

function createCdpBrowserDiagnostics({
  enabled = false,
  maxEvents = 10,
  maxOutputChars = 3600,
  maxTextLength = 220,
  maxStackFrames = 6,
  now = () => Date.now(),
} = {}) {
  const limits = {
    maxEvents: Math.max(0, Math.min(10, Number.isSafeInteger(maxEvents) ? maxEvents : 10)),
    maxOutputChars: Math.max(512, Math.min(3600, Number.isSafeInteger(maxOutputChars) ? maxOutputChars : 3600)),
    maxTextLength: Math.max(40, Math.min(220, Number.isSafeInteger(maxTextLength) ? maxTextLength : 220)),
    maxStackFrames: Math.max(0, Math.min(6, Number.isSafeInteger(maxStackFrames) ? maxStackFrames : 6)),
  };
  const events = [];
  let truncated = false;
  let droppedEventCount = 0;

  function add(event) {
    if (!enabled) return;
    if (events.length >= limits.maxEvents) {
      truncated = true;
      droppedEventCount = Math.min(9999, droppedEventCount + 1);
      return;
    }
    const candidate = [...events, event];
    if (JSON.stringify({ enabled: true, events: candidate, truncated: true, droppedEventCount: 9999 }).length > limits.maxOutputChars) {
      truncated = true;
      droppedEventCount = Math.min(9999, droppedEventCount + 1);
      return;
    }
    events.push(event);
  }

  function handleProtocolEvent(message) {
    if (!enabled || typeof message?.method !== 'string') return;
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    if (message.method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = (Array.isArray(params.args) ? params.args : [])
        .slice(0, 4)
        .map((argument) => {
          if (!argument || !['string', 'number', 'boolean'].includes(argument.type)) return '';
          if (typeof argument.value === 'string') return safeText(argument.value, limits.maxTextLength);
          if (typeof argument.value === 'number' || typeof argument.value === 'boolean') return String(argument.value);
          return '';
        })
        .filter(Boolean)
        .join(' ')
        .slice(0, limits.maxTextLength);
      add({ type: 'console-error', capturedAt: new Date(now()).toISOString(), text: text || 'console.error called; arguments omitted' });
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails && typeof params.exceptionDetails === 'object' ? params.exceptionDetails : {};
      const exception = details.exception && typeof details.exception === 'object' ? details.exception : {};
      const frames = Array.isArray(details.stackTrace?.callFrames) ? details.stackTrace.callFrames : [];
      const stack = frames.slice(0, limits.maxStackFrames).map((frame) => {
        const source = String(frame?.url ?? '').split(/[?#]/, 1)[0].split(/[\\/]/).filter(Boolean).slice(-2).join('/');
        return {
          functionName: safeText(frame?.functionName || '(anonymous)', 80),
          ...(source ? { source: safeText(source, 120) } : {}),
          ...(Number.isSafeInteger(frame?.lineNumber) && frame.lineNumber >= 0 ? { lineNumber: frame.lineNumber } : {}),
          ...(Number.isSafeInteger(frame?.columnNumber) && frame.columnNumber >= 0 ? { columnNumber: frame.columnNumber } : {}),
        };
      });
      add({
        type: 'uncaught-exception',
        capturedAt: new Date(now()).toISOString(),
        text: safeText(details.text || exception.description || exception.value || 'Uncaught JavaScript exception', limits.maxTextLength),
        stack,
      });
    }
  }

  function snapshot() {
    return { enabled: Boolean(enabled), events: enabled ? [...events] : [], truncated: enabled ? truncated : false, droppedEventCount: enabled ? droppedEventCount : 0 };
  }

  return { enabled: Boolean(enabled), handleProtocolEvent, snapshot };
}

const EMERGENCY_WORKSPACE_TEXT_FRAGMENTS = ['Emergency & Triage', 'Episode opened', 'draft created'];
const MAX_WORKSPACE_DIAGNOSTIC_CHARS = 3000;

function boundWorkspaceDiagnostic(result) {
  let bounded = result;
  while (JSON.stringify(bounded).length > MAX_WORKSPACE_DIAGNOSTIC_CHARS && bounded.visibleBodyText) {
    bounded = {
      ...bounded,
      visibleBodyText: bounded.visibleBodyText.slice(0, Math.floor(bounded.visibleBodyText.length / 2)),
      bodyTextTruncated: true,
    };
  }
  return bounded;
}

async function captureEmergencyWorkspaceTimeoutDiagnostics({ enabled = false, evaluate, now = () => Date.now() } = {}) {
  if (!enabled) return null;
  const capturedAt = new Date(now()).toISOString();
  const unavailableFragments = EMERGENCY_WORKSPACE_TEXT_FRAGMENTS.map((fragment) => ({ fragment, present: null }));
  if (typeof evaluate !== 'function') {
    return { capturedAt, captureError: 'Page diagnostic evaluator is unavailable.', requiredTextFragments: unavailableFragments };
  }
  try {
    const page = await evaluate(`(() => { const text = document.body?.innerText || ''; const fragments = ${JSON.stringify(EMERGENCY_WORKSPACE_TEXT_FRAGMENTS)}; return { readyState: document.readyState, title: document.title || '', urlPath: location.pathname || '', requiredTextPresence: fragments.map((fragment) => text.includes(fragment)), visibleBodyText: text.slice(0, 1200), bodyTextTruncated: text.length > 1200 }; })()`);
    const snapshot = page && typeof page === 'object' ? page : {};
    const body = typeof snapshot.visibleBodyText === 'string' ? snapshot.visibleBodyText.slice(0, 1200) : '';
    return boundWorkspaceDiagnostic({
      capturedAt,
      readyState: safeText(snapshot.readyState || 'unknown', 24),
      title: safeText(snapshot.title || '', 120),
      urlPath: safePagePath(snapshot.urlPath),
      visibleBodyText: safeText(body, 900),
      bodyTextTruncated: Boolean(snapshot.bodyTextTruncated || (typeof snapshot.visibleBodyText === 'string' && snapshot.visibleBodyText.length > 1200)),
      requiredTextFragments: EMERGENCY_WORKSPACE_TEXT_FRAGMENTS.map((fragment, index) => ({
        fragment,
        present: Array.isArray(snapshot.requiredTextPresence) && typeof snapshot.requiredTextPresence[index] === 'boolean'
          ? snapshot.requiredTextPresence[index]
          : null,
      })),
    });
  } catch (error) {
    return {
      capturedAt,
      captureError: safeText(error?.message || 'Page diagnostic evaluation failed.', 180),
      requiredTextFragments: unavailableFragments,
    };
  }
}

function listen(socket, event, handler) {
  if (typeof socket.addEventListener === 'function') socket.addEventListener(event, handler);
  else if (typeof socket.on === 'function') socket.on(event, handler);
}

function classifyCdpNavigationFailure(error) {
  if (error?.kind === 'cdp-error') {
    return { checkStatus: 'FAIL', outcome: 'explicit-cdp-error' };
  }
  if (error?.kind === 'timeout') {
    return { checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED', outcome: 'cdp-timeout' };
  }
  if (error?.kind === 'socket-closed') {
    return { checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED', outcome: 'socket-closed-before-response' };
  }
  if (error?.kind === 'socket-error') {
    return { checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED', outcome: 'socket-error-before-response' };
  }
  return { checkStatus: 'BROWSER_ENVIRONMENT_BLOCKED', outcome: 'cdp-error-unacknowledged' };
}

function createCdpNavigationFailureResult(error, command) {
  const classification = classifyCdpNavigationFailure(error);
  const safeCommand = command && typeof command === 'object' ? {
    ...(Number.isSafeInteger(command.id) ? { id: command.id } : {}),
    ...(typeof command.name === 'string' ? { name: safeText(command.name, 80) } : {}),
    ...(typeof command.sentAt === 'string' ? { sentAt: safeText(command.sentAt, 40) } : {}),
    ...(typeof command.responseAt === 'string' ? { responseAt: safeText(command.responseAt, 40) } : {}),
    ...(typeof command.failureAt === 'string' ? { failureAt: safeText(command.failureAt, 40) } : {}),
    ...(Number.isFinite(command.elapsedMs) && command.elapsedMs >= 0 ? { elapsedMs: command.elapsedMs } : {}),
    ...(typeof command.outcome === 'string' ? { outcome: safeText(command.outcome, 80) } : {}),
    ...(command.error && typeof command.error === 'object' ? {
      error: {
        ...(Number.isFinite(command.error.code) ? { code: command.error.code } : {}),
        ...(typeof command.error.message === 'string' ? { message: safeText(command.error.message) } : {}),
      },
    } : {}),
  } : null;
  const sourceDetail = error?.diagnostic;
  let safeError = sourceDetail && typeof sourceDetail === 'object'
    ? {
      ...(Number.isFinite(sourceDetail.code) ? { code: sourceDetail.code } : {}),
      ...(typeof sourceDetail.type === 'string' ? { type: safeText(sourceDetail.type, 40) } : {}),
      ...(typeof sourceDetail.name === 'string' ? { name: safeText(sourceDetail.name, 80) } : {}),
      ...(typeof sourceDetail.message === 'string' ? { message: safeText(sourceDetail.message) } : {}),
      ...(typeof sourceDetail.reason === 'string' ? { reason: safeText(sourceDetail.reason, 200) } : {}),
      ...(Number.isSafeInteger(sourceDetail.code) ? { closeCode: sourceDetail.code } : {}),
      ...(typeof sourceDetail.wasClean === 'boolean' ? { wasClean: sourceDetail.wasClean } : {}),
    }
    : { message: safeText(error?.message || 'CDP navigation failed') };
  if (Object.keys(safeError).length === 0) {
    safeError = { message: safeText(error?.message || 'CDP navigation failed') };
  }
  const detail = classification.checkStatus === 'FAIL'
    ? `Page.navigate returned an explicit CDP error: ${JSON.stringify({ command: safeCommand, error: safeError })}`
    : `Page.navigate did not receive a usable response (${classification.outcome}); navigation may have started: ${safeText(error?.message)}`;
  return {
    ...classification,
    browserStatus: classification.checkStatus === 'FAIL' ? 'FAIL' : 'BROWSER_ENVIRONMENT_BLOCKED',
    error: safeError,
    check: {
      name: 'browser direct /emergency verification',
      status: classification.checkStatus,
      detail,
    },
  };
}

function createCdpClient(socket, {
  timeoutMs = 3000,
  now = () => Date.now(),
  onNavigationDiagnostic = () => {},
  onProtocolEvent = () => {},
  onUnmatchedResponse = () => {},
} = {}) {
  let nextId = 1;
  const pending = new Map();
  const recentlyTimedOutNavigationIds = new Set();
  const timedOutNavigationIdOrder = [];
  const diagnostics = { socketEvents: [] };

  function publishUnmatchedResponse(record) {
    try { onUnmatchedResponse({ ...record, webSocketReadyState: Number.isInteger(socket?.readyState) ? socket.readyState : null }); }
    catch { /* Optional diagnostic observers must not affect CDP behavior. */ }
  }

  function rememberTimedOutNavigation(id) {
    if (recentlyTimedOutNavigationIds.has(id)) return;
    recentlyTimedOutNavigationIds.add(id);
    timedOutNavigationIdOrder.push(id);
    while (timedOutNavigationIdOrder.length > 8) {
      recentlyTimedOutNavigationIds.delete(timedOutNavigationIdOrder.shift());
    }
  }

  function recordUnmatchedResponse(message) {
    const id = Number.isSafeInteger(message?.id) && message.id > 0 ? message.id : null;
    const matchesTimedOutPageNavigate = id === null ? null : recentlyTimedOutNavigationIds.has(id);
    const hasError = message?.error !== undefined && message.error !== null;
    const classification = matchesTimedOutPageNavigate === true
      ? hasError ? 'late-navigation-error' : 'late-navigation-result'
      : hasError ? 'unmatched-error' : 'unmatched-result';
    const errorCode = Number.isSafeInteger(message?.error?.code)
      && Math.abs(message.error.code) <= 99999
      ? message.error.code
      : null;
    publishUnmatchedResponse({
      commandId: id,
      classification,
      observedAt: new Date(now()).toISOString(),
      matchesTimedOutPageNavigate,
      ...(errorCode === null ? {} : { errorCode }),
    });
  }

  function recordUnidentifiableMessage(classification) {
    publishUnmatchedResponse({
      commandId: null,
      classification,
      observedAt: new Date(now()).toISOString(),
      matchesTimedOutPageNavigate: null,
    });
  }

  function publish(command) {
    if (command.name === 'Page.navigate') {
      try { onNavigationDiagnostic({ ...command }); } catch { /* Diagnostics must not affect CDP requests. */ }
    }
  }

  function rejectPending(kind, message, detail) {
    for (const [id, entry] of pending) {
      pending.delete(id);
      clearTimeout(entry.timer);
      if (entry.command) {
        entry.command.outcome = kind;
        entry.command.error = detail;
        entry.command.failureAt = new Date(now()).toISOString();
        entry.command.elapsedMs = Math.max(0, now() - entry.sentAtMs);
        publish(entry.command);
      }
      const error = new Error(message);
      error.kind = kind;
      error.diagnostic = detail;
      entry.reject(error);
    }
  }

  listen(socket, 'message', (event) => {
    let message;
    try {
      const payload = event?.data ?? event;
      message = JSON.parse(typeof payload === 'string' ? payload : String(payload));
    } catch {
      recordUnidentifiableMessage('malformed-json');
      return;
    }
    if (!Number.isSafeInteger(message?.id)) {
      if (typeof message?.method === 'string') {
        try { onProtocolEvent(message); } catch { /* Diagnostic observers must not affect CDP behavior. */ }
      } else if (message && typeof message === 'object' && Object.hasOwn(message, 'id')) {
        recordUnidentifiableMessage('unidentifiable-response-id');
      } else {
        recordUnidentifiableMessage('unidentifiable-message');
      }
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) {
      recordUnmatchedResponse(message);
      return;
    }
    pending.delete(message.id);
    clearTimeout(entry.timer);
    const responseAt = new Date(now()).toISOString();
    const elapsedMs = Math.max(0, now() - entry.sentAtMs);
    if (entry.command) {
      entry.command.responseAt = responseAt;
      entry.command.elapsedMs = elapsedMs;
      entry.command.outcome = message.error ? 'cdp-error' : 'response';
      if (message.error) {
        entry.command.error = {
          code: Number.isFinite(message.error.code) ? message.error.code : null,
          message: safeText(message.error.message),
        };
      }
      publish(entry.command);
    }
    if (message.error) {
      const detail = {
        code: Number.isFinite(message.error.code) ? message.error.code : null,
        message: safeText(message.error.message),
      };
      const error = new Error(`CDP ${entry.method} failed: ${detail.message}`);
      error.kind = 'cdp-error';
      error.diagnostic = detail;
      entry.reject(error);
    } else {
      entry.resolve(message.result || {});
    }
  });

  listen(socket, 'close', (event) => {
    const reason = safeText(event?.reason, 200);
    const detail = {
      type: 'close',
      at: new Date(now()).toISOString(),
      code: Number.isSafeInteger(event?.code) ? event.code : null,
      wasClean: typeof event?.wasClean === 'boolean' ? event.wasClean : null,
      ...(reason ? { reason } : {}),
    };
    diagnostics.socketEvents.push(detail);
    rejectPending('socket-closed', `CDP WebSocket closed before the command response${reason ? `: ${reason}` : '.'}`, detail);
  });

  listen(socket, 'error', (event) => {
    const source = event?.error || event;
    const detail = {
      type: 'error',
      at: new Date(now()).toISOString(),
      name: safeText(source?.name || 'WebSocketError', 80),
      message: safeText(source?.message || event?.message || 'WebSocket error'),
    };
    diagnostics.socketEvents.push(detail);
    rejectPending('socket-error', `CDP WebSocket error: ${detail.message}`, detail);
  });

  return {
    diagnostics,
    send(method, params = {}) {
      const id = nextId++;
      const sentAtMs = now();
      const command = method === 'Page.navigate' ? {
        id,
        name: method,
        sentAt: new Date(sentAtMs).toISOString(),
        responseAt: null,
        elapsedMs: null,
        outcome: 'pending',
        error: null,
      } : null;
      if (command) publish(command);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          if (command) {
            command.outcome = 'timeout';
            command.failureAt = new Date(now()).toISOString();
            command.elapsedMs = Math.max(0, now() - sentAtMs);
            if (method === 'Page.navigate') rememberTimedOutNavigation(id);
            publish(command);
          }
          const error = new Error(`Browser DevTools command timed out: ${method}.`);
          error.kind = 'timeout';
          error.diagnostic = command ? { ...command } : { name: method, id, outcome: 'timeout' };
          reject(error);
        }, timeoutMs);
        pending.set(id, { method, sentAtMs, command, timer, resolve, reject });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch (sourceError) {
          pending.delete(id);
          clearTimeout(timer);
          const detail = { name: safeText(sourceError?.name || 'Error', 80), message: safeText(sourceError?.message) };
          if (command) {
            command.outcome = 'socket-error';
            command.error = detail;
            command.failureAt = new Date(now()).toISOString();
            command.elapsedMs = Math.max(0, now() - sentAtMs);
            publish(command);
          }
          const error = new Error(`CDP WebSocket send failed: ${detail.message}`);
          error.kind = 'socket-error';
          error.diagnostic = detail;
          reject(error);
        }
      });
    },
  };
}

module.exports = {
  captureEmergencyWorkspaceTimeoutDiagnostics,
  classifyCdpNavigationFailure,
  createCdpBrowserDiagnostics,
  createCdpClient,
  createCdpNavigationFailureResult,
  safeCdpDiagnosticText: safeText,
};
