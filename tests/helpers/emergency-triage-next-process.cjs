/* eslint-disable @typescript-eslint/no-require-imports */
const { fork } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { installRequiredServerFilesDiagnostic, redactStack } = require('./emergency-required-manifest-diagnostic.cjs');
const { installEmergencyNextTypeGenerationSerialization } = require('./emergency-next-type-generation-serialization.cjs');
const { installEmergencyNextTypeConfigIsolation } = require('./emergency-next-type-config-isolation.cjs');
const {
  createPatientVisitWorkerHttpDiagnostics,
  normalizePatientVisitWorkerHttpDiagnostics,
  wrapPatientVisitRequestHandler,
} = require('./patient-visit-worker-http-diagnostics.cjs');
const {
  createPatientVisitRequestErrorDiagnostics,
  normalizePatientVisitRequestErrorDiagnostics,
  REQUEST_ERROR_RECORDER_SYMBOL,
  REQUEST_ERROR_LIFECYCLE_SYMBOL,
} = require('./patient-visit-request-error-diagnostics.cjs');

const PATIENT_VISIT_REQUEST_ERROR_ENV = 'HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS';
const MAX_NEXT_OUTPUT_EVENTS = 8;
const MAX_NEXT_OUTPUT_DIAGNOSTIC_CHARS = 2400;
const MAX_NEXT_OUTPUT_COUNTER = 9999;
const NEXT_OUTPUT_PHASES = new Set(['startup', 'request', 'shutdown']);
const NEXT_OUTPUT_ERROR_NAMES = new Set([
  'Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'AggregateError',
  'InvariantError', 'ChunkLoadError', 'ModuleNotFoundError',
]);
const NEXT_OUTPUT_ERROR_CODES = new Set([
  'ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE',
  'ENOTFOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_REQUIRE_ESM', 'ERR_INVALID_MODULE_SPECIFIER',
  '28P01', '42501', '42P01', '3D000', '08001', '08006',
]);
const NEXT_STARTUP_SOURCE_CATEGORIES = new Set([
  'module-resolver', 'next-compiler', 'worker', 'filesystem', 'unknown',
]);
const NEXT_STARTUP_RESOURCE_CATEGORIES = new Set([
  'missing-module', 'missing-generated-file', 'missing-directory', 'unknown',
]);
const NEXT_STARTUP_SIGNALS = new Set([
  'SIGABRT', 'SIGALRM', 'SIGBREAK', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGFPE', 'SIGHUP',
  'SIGILL', 'SIGINT', 'SIGIO', 'SIGIOT', 'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV',
  'SIGSTOP', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGUNUSED', 'SIGURG',
  'SIGUSR1', 'SIGUSR2', 'SIGVTALRM', 'SIGWINCH', 'SIGXCPU', 'SIGXFSZ',
]);
const STARTUP_FAILURE_SUMMARY_KEYS = new Set([
  'errorName', 'errorCode', 'sourceCategory', 'resourceCategory', 'phase',
  'childExitCode', 'childExitSignal', 'readyAcknowledged',
]);
const NEXT_OUTPUT_SOURCES = Object.freeze([
  ['patient-profile', /patient-profile\.tsx?/i],
  ['patient-profile-page', /(?:^|[\\/])page\.tsx?/i],
  ['hospital-shell', /hospital-shell\.tsx?/i],
  ['next-dev-server', /next-dev-server\.(?:js|ts)/i],
  ['next-base-server', /base-server\.(?:js|ts)/i],
  ['next-app-render', /app-render\.(?:js|ts)/i],
  ['next-route-module', /route-module\.(?:js|ts)/i],
  ['next-turbopack', /turbopack/i],
]);

const NEXT_DIST_DIR = '.next-emergency-local-verification';
const NEXT_DEV_DIST_DIR = path.join(NEXT_DIST_DIR, 'dev');

function redact(text) {
  return String(text ?? '')
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, '$1[redacted]')
    .replace(/((?:password|passwd|secret|token)=)[^&\s]+/gi, '$1[redacted]');
}

function startupSourceCategoryFor(message, errorCode) {
  if (/module not found|cannot find module|can't resolve|module resolution|err_module_not_found/i.test(message)) {
    return 'module-resolver';
  }
  if (/next(?:\.js)?[^\r\n]{0,80}(?:compiler|compilation|turbopack|webpack)|(?:compiler|compilation|turbopack|webpack)[^\r\n]{0,80}next/i.test(message)) {
    return 'next-compiler';
  }
  if (/\bworker(?: process| thread| entry)?\b/i.test(message)) return 'worker';
  if (['ENOENT', 'EACCES', 'EPERM'].includes(errorCode)
    || /\b(?:filesystem|syscall|file system)\b/i.test(message)) return 'filesystem';
  return 'unknown';
}

function startupResourceCategoryFor(message, errorCode) {
  if (/module not found|cannot find module|can't resolve|err_module_not_found/i.test(message)) {
    return 'missing-module';
  }
  if (errorCode === 'ENOENT'
    && (/(?:^|[\\/])\.next(?:-[^\\/\s]+)?(?:[\\/]|$)/i.test(message)
      || /(?:^|[\\/])(?:routes\.d\.ts|validator\.ts|app-paths-manifest\.json|required-server-files\.json)(?:['"\s:]|$)/i.test(message))) {
    return 'missing-generated-file';
  }
  if (errorCode === 'ENOENT'
    && (/\b(?:scandir|opendir|readdir)\b/i.test(message)
      || /\b(?:directory|folder)\b[^\r\n]{0,80}\b(?:missing|not found|does not exist)\b/i.test(message))) {
    return 'missing-directory';
  }
  return 'unknown';
}

function createStartupFailureSummary(error) {
  const name = typeof error?.name === 'string' && NEXT_OUTPUT_ERROR_NAMES.has(error.name)
    ? error.name : null;
  const code = typeof error?.code === 'string' && NEXT_OUTPUT_ERROR_CODES.has(error.code)
    ? error.code : null;
  const message = typeof error?.message === 'string' ? error.message.slice(0, 4096) : '';
  return {
    errorName: name,
    errorCode: code,
    sourceCategory: startupSourceCategoryFor(message, code),
    resourceCategory: startupResourceCategoryFor(message, code),
    phase: 'startup',
    childExitCode: null,
    childExitSignal: null,
    readyAcknowledged: false,
  };
}

function normalizeStartupFailureSummary(value) {
  const source = value && typeof value === 'object' ? value : {};
  const exitCode = Number.isInteger(source.childExitCode) && source.childExitCode >= 0 && source.childExitCode <= 255
    ? source.childExitCode : null;
  return {
    errorName: typeof source.errorName === 'string' && NEXT_OUTPUT_ERROR_NAMES.has(source.errorName)
      ? source.errorName : null,
    errorCode: typeof source.errorCode === 'string' && NEXT_OUTPUT_ERROR_CODES.has(source.errorCode)
      ? source.errorCode : null,
    sourceCategory: NEXT_STARTUP_SOURCE_CATEGORIES.has(source.sourceCategory)
      ? source.sourceCategory : 'unknown',
    resourceCategory: NEXT_STARTUP_RESOURCE_CATEGORIES.has(source.resourceCategory)
      ? source.resourceCategory : 'unknown',
    phase: 'startup',
    childExitCode: exitCode,
    childExitSignal: typeof source.childExitSignal === 'string' && NEXT_STARTUP_SIGNALS.has(source.childExitSignal)
      ? source.childExitSignal : null,
    readyAcknowledged: source.readyAcknowledged === true,
  };
}

function validateStartupFailureSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 'missing-or-malformed', summary: normalizeStartupFailureSummary(null) };
  }
  const keys = Object.keys(value);
  if (keys.length !== STARTUP_FAILURE_SUMMARY_KEYS.size
    || keys.some((key) => !STARTUP_FAILURE_SUMMARY_KEYS.has(key))) {
    return { status: 'missing-or-malformed', summary: normalizeStartupFailureSummary(null) };
  }
  const nullableAllowed = (item, allowed) => item === null || (typeof item === 'string' && allowed.has(item));
  const validExitCode = value.childExitCode === null
    || (Number.isInteger(value.childExitCode) && value.childExitCode >= 0 && value.childExitCode <= 255);
  const validSignal = value.childExitSignal === null
    || (typeof value.childExitSignal === 'string' && NEXT_STARTUP_SIGNALS.has(value.childExitSignal));
  const valid = nullableAllowed(value.errorName, NEXT_OUTPUT_ERROR_NAMES)
    && nullableAllowed(value.errorCode, NEXT_OUTPUT_ERROR_CODES)
    && typeof value.sourceCategory === 'string' && NEXT_STARTUP_SOURCE_CATEGORIES.has(value.sourceCategory)
    && typeof value.resourceCategory === 'string' && NEXT_STARTUP_RESOURCE_CATEGORIES.has(value.resourceCategory)
    && value.phase === 'startup'
    && validExitCode
    && validSignal
    && !(value.childExitCode !== null && value.childExitSignal !== null)
    && value.readyAcknowledged === false;
  return {
    status: valid ? 'valid' : 'missing-or-malformed',
    summary: valid ? normalizeStartupFailureSummary(value) : normalizeStartupFailureSummary(null),
  };
}

function mergeStartupFailureExit(summary, code, signal) {
  return normalizeStartupFailureSummary({
    ...(summary || {}),
    childExitCode: code,
    childExitSignal: signal,
    readyAcknowledged: false,
  });
}

function appendTail(current, chunk) {
  return (current + String(chunk)).slice(-6000);
}

function createEmergencyNextOutputDiagnostics({ now = () => Date.now() } = {}) {
  const buffers = { stdout: '', stderr: '' };
  const events = [];
  const activeStackFrames = { stdout: null, stderr: null };
  let phase = 'startup';
  let droppedEventCount = 0;

  function safeTimestamp() {
    try {
      const value = now();
      return Number.isFinite(value) && value >= 0 ? new Date(value).toISOString() : null;
    } catch { return null; }
  }

  function sourceLabels(line) {
    return NEXT_OUTPUT_SOURCES.filter(([, pattern]) => pattern.test(line)).map(([label]) => label).slice(0, 4);
  }

  function categoryFor(line) {
    if (/compile|compilation|failed to build/i.test(line)) return 'compiler-output';
    if (/module not found|cannot find module|can't resolve|module resolution/i.test(line)) return 'module-resolution-output';
    if (/enoent|eacces|eperm|filesystem|no such file/i.test(line)) return 'filesystem-output';
    if (/econnrefused|econnreset|etimedout|network|socket/i.test(line)) return 'network-output';
    if (/shutdown|server close|cleanup/i.test(line) && phase === 'shutdown') return 'shutdown-output';
    if (/request|render|route|server component/i.test(line)) return 'request-render-output';
    return 'runtime-output';
  }

  function sourceCategoryFor(line, errorCode) {
    if (/module not found|cannot find module|can't resolve|module resolution|err_module_not_found/i.test(line)) {
      return 'module-resolver';
    }
    if (/next(?:\.js)?[^\r\n]{0,80}(?:compiler|compilation|turbopack|webpack)|(?:compiler|compilation|turbopack|webpack)[^\r\n]{0,80}next/i.test(line)) {
      return 'next-compiler';
    }
    if (/\bworker(?: process| thread| entry)?\b/i.test(line)) return 'worker';
    if (['ENOENT', 'EACCES', 'EPERM'].includes(errorCode)
      || /\b(?:filesystem|syscall|file system)\b/i.test(line)) return 'filesystem';
    return 'unknown';
  }

  function resourceCategoryFor(line, errorCode) {
    if (/module not found|cannot find module|can't resolve|err_module_not_found/i.test(line)) {
      return 'missing-module';
    }
    if (errorCode === 'ENOENT'
      && (/(?:^|[\\/])\.next(?:-[^\\/\s]+)?(?:[\\/]|$)/i.test(line)
        || /(?:^|[\\/])(?:routes\.d\.ts|validator\.ts|app-paths-manifest\.json|required-server-files\.json)(?:['"\s:]|$)/i.test(line))) {
      return 'missing-generated-file';
    }
    if (errorCode === 'ENOENT'
      && (/\b(?:scandir|opendir|readdir)\b/i.test(line)
        || /\b(?:directory|folder)\b[^\r\n]{0,80}\b(?:missing|not found|does not exist)\b/i.test(line))) {
      return 'missing-directory';
    }
    return 'unknown';
  }

  function requestCorrelationFor(observedAt, httpDiagnostics) {
    if (!httpDiagnostics || httpDiagnostics.available !== true
      || !['observed', 'not-observed'].includes(httpDiagnostics.requestObservation)
      || !Array.isArray(httpDiagnostics.events)) return 'unknown';
    const eventTime = Date.parse(observedAt);
    if (!Number.isFinite(eventTime)) return 'unknown';
    const intervals = httpDiagnostics.events.map((request) => ({
      start: Date.parse(request?.requestReceivedAt),
      end: Date.parse(request?.responseFinishedAt || request?.responseClosedAt),
    }));
    if (intervals.some(({ start, end }) => Number.isFinite(start) && Number.isFinite(end)
      && eventTime >= start && eventTime <= end)) return 'temporal-overlap';
    const complete = httpDiagnostics.truncated !== true
      && Number(httpDiagnostics.droppedEventCount || 0) === 0
      && intervals.every(({ start, end }) => Number.isFinite(start) && Number.isFinite(end));
    return complete ? 'no-overlap' : 'unknown';
  }

  function addEvent(stream, line) {
    if (events.length >= MAX_NEXT_OUTPUT_EVENTS) {
      droppedEventCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, droppedEventCount + 1);
      activeStackFrames[stream] = null;
      return;
    }
    const nameMatch = /\b(Error|TypeError|ReferenceError|SyntaxError|RangeError|URIError|AggregateError|InvariantError|ChunkLoadError|ModuleNotFoundError)\b/.exec(line);
    const codeMatch = /\b(ENOENT|EACCES|EPERM|EADDRINUSE|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|ERR_MODULE_NOT_FOUND|ERR_REQUIRE_ESM|ERR_INVALID_MODULE_SPECIFIER|28P01|42501|42P01|3D000|08001|08006)\b/.exec(line);
    const labels = sourceLabels(line);
    const event = {
      phase,
      phaseMeaning: 'worker-lifecycle',
      stream,
      observedAt: safeTimestamp(),
      category: categoryFor(line),
      classificationBasis: 'bounded-output-pattern',
      errorName: nameMatch && NEXT_OUTPUT_ERROR_NAMES.has(nameMatch[1]) ? nameMatch[1] : null,
      errorCode: codeMatch && NEXT_OUTPUT_ERROR_CODES.has(codeMatch[1]) ? codeMatch[1] : null,
      sourceCategory: sourceCategoryFor(line, codeMatch?.[1]),
      resourceCategory: resourceCategoryFor(line, codeMatch?.[1]),
      requestCorrelation: 'unknown',
      sourceLabels: labels,
    };
    if (!event.observedAt) event.observedAt = null;
    events.push(event);
    activeStackFrames[stream] = { event, remaining: 4 };
  }

  function observeLine(stream, value) {
    const line = String(value).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 4096);
    if (/\b(?:error|exception|failed|failure|fatal|panic|uncaught|enoent|eacces|eperm|err_module_not_found)\b|module not found|cannot find module|can't resolve|[⨯×]/i.test(line)) {
      addEvent(stream, line);
      return;
    }
    const active = activeStackFrames[stream];
    if (active && /^\s+at\s/.test(line)) {
      for (const label of sourceLabels(line)) {
        if (!active.event.sourceLabels.includes(label) && active.event.sourceLabels.length < 4) {
          active.event.sourceLabels.push(label);
        }
      }
      active.remaining -= 1;
      if (active.remaining <= 0) activeStackFrames[stream] = null;
      return;
    }
    if (line.trim()) activeStackFrames[stream] = null;
  }

  function flush(stream) {
    if (!Object.hasOwn(buffers, stream)) return;
    const pending = buffers[stream];
    buffers[stream] = '';
    if (pending) observeLine(stream, pending);
  }

  function observe(stream, chunk) {
    if (!Object.hasOwn(buffers, stream)) return false;
    try {
      const pieces = (buffers[stream] + String(chunk)).split(/\r?\n/);
      buffers[stream] = pieces.pop().slice(-4096);
      for (const line of pieces) observeLine(stream, line);
      return true;
    } catch {
      droppedEventCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, droppedEventCount + 1);
      return false;
    }
  }

  function setPhase(value) {
    if (!NEXT_OUTPUT_PHASES.has(value)) return false;
    phase = value;
    return true;
  }

  function snapshot({ patientProfileHttpDiagnostics } = {}) {
    flush('stdout');
    flush('stderr');
    for (const event of events) {
      event.requestCorrelation = requestCorrelationFor(event.observedAt, patientProfileHttpDiagnostics);
    }
    let result = {
      available: true,
      phase,
      eventCount: events.length,
      events: events.slice(),
      droppedEventCount,
      truncated: droppedEventCount > 0,
    };
    while (JSON.stringify(result).length > MAX_NEXT_OUTPUT_DIAGNOSTIC_CHARS && result.events.length) {
      result.events.shift();
      droppedEventCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, droppedEventCount + 1);
      result = {
        ...result,
        eventCount: result.events.length,
        events: result.events.slice(),
        droppedEventCount,
        truncated: true,
      };
    }
    return result;
  }

  return { observe, setPhase, snapshot };
}

function normalizeEmergencyNextOutputDiagnostics(value) {
  if (!value || typeof value !== 'object' || value.available !== true
    || !NEXT_OUTPUT_PHASES.has(value.phase) || !Array.isArray(value.events)) return null;

  const allowedCategories = new Set([
    'compiler-output', 'module-resolution-output', 'filesystem-output', 'network-output',
    'shutdown-output', 'request-render-output', 'runtime-output',
  ]);
  const allowedSources = new Set(NEXT_OUTPUT_SOURCES.map(([label]) => label));
  const allowedCorrelations = new Set(['temporal-overlap', 'no-overlap', 'unknown']);
  const events = [];
  let omittedCount = Math.max(0, Math.min(MAX_NEXT_OUTPUT_COUNTER,
    Number.isInteger(value.droppedEventCount) ? value.droppedEventCount : 0));
  const candidates = value.events.slice(0, MAX_NEXT_OUTPUT_EVENTS);
  omittedCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, omittedCount + Math.max(0, value.events.length - candidates.length));

  for (const source of candidates) {
    if (!source || typeof source !== 'object'
      || !NEXT_OUTPUT_PHASES.has(source.phase)
      || !['stdout', 'stderr'].includes(source.stream)
      || !allowedCategories.has(source.category)
      || source.classificationBasis !== 'bounded-output-pattern'
      || (source.errorName !== null && !NEXT_OUTPUT_ERROR_NAMES.has(source.errorName))
      || (source.errorCode !== null && !NEXT_OUTPUT_ERROR_CODES.has(source.errorCode))
      || !NEXT_STARTUP_SOURCE_CATEGORIES.has(source.sourceCategory)
      || !NEXT_STARTUP_RESOURCE_CATEGORIES.has(source.resourceCategory)
      || !allowedCorrelations.has(source.requestCorrelation)
      || (source.observedAt !== null && (typeof source.observedAt !== 'string'
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(source.observedAt)
        || !Number.isFinite(Date.parse(source.observedAt))))) {
      omittedCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, omittedCount + 1);
      continue;
    }
    const labels = Array.isArray(source.sourceLabels)
      ? source.sourceLabels.filter((label) => allowedSources.has(label)).slice(0, 4)
      : [];
    events.push({
      phase: source.phase,
      phaseMeaning: 'worker-lifecycle',
      stream: source.stream,
      observedAt: source.observedAt,
      category: source.category,
      classificationBasis: 'bounded-output-pattern',
      errorName: source.errorName,
      errorCode: source.errorCode,
      sourceCategory: source.sourceCategory,
      resourceCategory: source.resourceCategory,
      requestCorrelation: source.requestCorrelation,
      sourceLabels: labels,
    });
  }

  const result = {
    available: true,
    phase: value.phase,
    eventCount: events.length,
    events,
    droppedEventCount: omittedCount,
    truncated: value.truncated === true || omittedCount > 0,
  };
  while (JSON.stringify(result).length > MAX_NEXT_OUTPUT_DIAGNOSTIC_CHARS && result.events.length) {
    result.events.shift();
    result.eventCount = result.events.length;
    result.droppedEventCount = Math.min(MAX_NEXT_OUTPUT_COUNTER, result.droppedEventCount + 1);
    result.truncated = true;
  }
  return JSON.stringify(result).length <= MAX_NEXT_OUTPUT_DIAGNOSTIC_CHARS ? result : null;
}

function sendWorkerMessage(message) {
  if (!process.connected) return Promise.resolve(false);
  return new Promise((resolve) => {
    try { process.send(message, (error) => resolve(!error)); } catch { resolve(false); }
  });
}

async function finishWorkerShutdown({
  shutdown,
  captureDiagnostics,
  captureAdditionalDiagnostics = () => null,
  sendMessage = sendWorkerMessage,
  disconnect = () => { if (process.connected) process.disconnect(); },
  exit = (code) => process.exit(code),
}) {
  try {
    await shutdown();
    let additionalDiagnostics = null;
    try { additionalDiagnostics = captureAdditionalDiagnostics(); } catch { /* Optional diagnostics must not affect shutdown. */ }
    const delivered = await sendMessage({
      type: 'stopped',
      activeResourceDiagnostics: captureDiagnostics(),
      ...(additionalDiagnostics && typeof additionalDiagnostics === 'object' ? { additionalDiagnostics } : {}),
    });
    if (!delivered) throw new Error('Next worker shutdown acknowledgement could not be delivered.');
    disconnect();
    exit(0);
  } catch (error) {
    const causes = error instanceof AggregateError && Array.isArray(error.errors) ? error.errors : [error];
    const details = causes.map((cause) => cause?.message).filter((message) => typeof message === 'string' && message);
    const message = redact(details.join('; ') || error?.message || 'Emergency Next child shutdown failed.').slice(0, 1000);
    let additionalDiagnostics = null;
    try { additionalDiagnostics = captureAdditionalDiagnostics(); } catch { /* Optional diagnostics must not affect shutdown. */ }
    await sendMessage({
      type: 'shutdown-error',
      message,
      ...(additionalDiagnostics && typeof additionalDiagnostics === 'object' ? { additionalDiagnostics } : {}),
    });
    disconnect();
    exit(1);
  }
}

function createWorkerShutdownHandler(options) {
  let shutdownCompletion;
  return (message) => {
    if (message?.type !== 'shutdown') return undefined;
    if (!shutdownCompletion) shutdownCompletion = finishWorkerShutdown(options);
    return shutdownCompletion;
  };
}

function normalizeDiagnostics(diagnostics) {
  if (!diagnostics || typeof diagnostics !== 'object') return null;
  const normalized = {};
  for (const key of [
    'workerScript',
    'workingDirectory',
    'intendedDistDir',
    'configLoaderExport',
    'originalProjectDistDir',
    'projectResolvedDistDirRoot',
    'resolvedDistDirRoot',
    'resolvedDevDistDir',
    'expectedLockPath',
    'typeConfigIsolation',
  ]) {
    if (typeof diagnostics[key] === 'string') normalized[key] = redact(diagnostics[key]);
    else if (key === 'typeConfigIsolation' && diagnostics[key] && typeof diagnostics[key] === 'object') {
      normalized.typeConfigIsolation = {
        enabled: diagnostics[key].enabled === true,
        rootNextEnvRedirected: diagnostics[key].rootNextEnvRedirected === true,
        rootTsconfigRedirected: diagnostics[key].rootTsconfigRedirected === true,
        activeNextEnvWrites: Number.isInteger(diagnostics[key].activeNextEnvWrites)
          ? Math.max(0, diagnostics[key].activeNextEnvWrites) : 0,
        nextEnvWriteFailures: Number.isInteger(diagnostics[key].nextEnvWriteFailures)
          ? Math.max(0, diagnostics[key].nextEnvWriteFailures) : 0,
        ...(typeof diagnostics[key].workerTsconfigPath === 'string'
          ? { workerTsconfigPath: redact(diagnostics[key].workerTsconfigPath) } : {}),
        ...(typeof diagnostics[key].isolatedNextEnvPath === 'string'
          ? { isolatedNextEnvPath: redact(diagnostics[key].isolatedNextEnvPath) } : {}),
      };
    }
  }
  if (typeof diagnostics.lockDistDirEnabled === 'boolean') {
    normalized.lockDistDirEnabled = diagnostics.lockDistDirEnabled;
  }
  if (diagnostics.requiredServerFilesDiagnostic
    && typeof diagnostics.requiredServerFilesDiagnostic === 'object') {
    normalized.requiredServerFilesDiagnostic = {
      enabled: diagnostics.requiredServerFilesDiagnostic.enabled === true,
      installed: diagnostics.requiredServerFilesDiagnostic.installed === true,
      ...(typeof diagnostics.requiredServerFilesDiagnostic.path === 'string'
        ? { path: redact(diagnostics.requiredServerFilesDiagnostic.path) } : {}),
    };
  }
  if (diagnostics.typeGeneration && typeof diagnostics.typeGeneration === 'object') {
    const source = diagnostics.typeGeneration;
    const normalizedTypeGeneration = {};
    for (const key of [
      'enabled', 'complete', 'callbackRegistrations', 'callbacksStarted',
      'callbacksCompleted', 'callbacksFailed', 'activeCallbacks', 'queuedCallbacks', 'activeWrites',
    ]) {
      if (typeof source[key] === 'boolean') normalizedTypeGeneration[key] = source[key];
      else if (Number.isInteger(source[key]) && source[key] >= 0) normalizedTypeGeneration[key] = source[key];
    }
    if (Array.isArray(source.files)) {
      normalizedTypeGeneration.files = source.files
        .filter((file) => file && ['routes.d.ts', 'validator.ts'].includes(file.name))
        .map((file) => {
          const normalizedFile = { name: file.name };
          for (const key of ['writesStarted', 'writesCompleted', 'activeWrites', 'maxConcurrentWrites', 'failures']) {
            if (Number.isInteger(file[key]) && file[key] >= 0) normalizedFile[key] = file[key];
          }
          return normalizedFile;
        });
    }
    if (Array.isArray(source.writeFailures)) {
      normalizedTypeGeneration.writeFailures = source.writeFailures
        .filter((failure) => failure && ['routes.d.ts', 'validator.ts'].includes(failure.file))
        .slice(0, 8)
        .map((failure) => ({
          file: failure.file,
          code: redact(failure.code).slice(0, 64),
          message: redact(failure.message).slice(0, 300),
        }));
    }
    if (Array.isArray(source.callbackFailures)) {
      normalizedTypeGeneration.callbackFailures = source.callbackFailures
        .slice(0, 8)
        .filter((failure) => failure && typeof failure === 'object')
        .map((failure) => ({
          code: redact(failure.code).slice(0, 64),
          message: redact(failure.message).slice(0, 300),
        }));
    }
    normalized.typeGeneration = normalizedTypeGeneration;
  }
  return normalized;
}

function normalizeRequiredServerFilesAccess(diagnostic, expectedPath) {
  let actualPath;
  let expected;
  try {
    actualPath = typeof diagnostic?.path === 'string' ? path.resolve(diagnostic.path) : null;
    expected = path.resolve(expectedPath);
  } catch { return null; }
  const samePath = process.platform === 'win32'
    ? actualPath?.toLowerCase() === expected.toLowerCase()
    : actualPath === expected;
  if (!diagnostic || diagnostic.operation !== 'fs.readFileSync'
    || diagnostic.errorCode !== 'ENOENT'
    || !samePath
    || typeof diagnostic.stack !== 'string') return null;
  return {
    operation: diagnostic.operation,
    path: redact(diagnostic.path),
    errorCode: diagnostic.errorCode,
    ...(typeof diagnostic.capturedAt === 'string' ? { capturedAt: diagnostic.capturedAt } : {}),
    stack: redactStack(diagnostic.stack),
  };
}

function normalizeResourceTypeCounts(counts) {
  if (!Array.isArray(counts)) return undefined;
  return counts
    .filter((item) => item && typeof item.type === 'string'
      && /^[A-Za-z][A-Za-z0-9_$]{0,63}$/.test(item.type)
      && Number.isSafeInteger(item.count) && item.count >= 0)
    .map(({ type, count }) => ({ type, count }));
}

function normalizeActiveResourceDiagnostics(diagnostics) {
  if (!diagnostics || typeof diagnostics !== 'object') return null;
  const normalized = {};
  if (typeof diagnostics.phase === 'string') normalized.phase = diagnostics.phase;
  if (typeof diagnostics.capturedAt === 'string') normalized.capturedAt = diagnostics.capturedAt;
  for (const key of ['activeResourceTypeCounts', 'activeHandleTypeCounts', 'activeRequestTypeCounts']) {
    const counts = normalizeResourceTypeCounts(diagnostics[key]);
    if (counts !== undefined) normalized[key] = counts;
  }
  for (const key of ['ipcChannelConnected', 'httpServerListening']) {
    if (typeof diagnostics[key] === 'boolean') normalized[key] = diagnostics[key];
  }
  if (typeof diagnostics.upgradedSocketCountAvailable === 'boolean') {
    normalized.upgradedSocketCountAvailable = diagnostics.upgradedSocketCountAvailable;
  }
  if (Number.isSafeInteger(diagnostics.upgradedSocketCount) && diagnostics.upgradedSocketCount >= 0) {
    normalized.upgradedSocketCount = diagnostics.upgradedSocketCount;
  }
  return Object.keys(normalized).length ? normalized : null;
}

function countResourceTypes(values, getType) {
  if (!Array.isArray(values)) return null;
  const counts = new Map();
  for (const value of values) {
    const type = getType(value);
    if (typeof type !== 'string' || !/^[A-Za-z][A-Za-z0-9_$]{0,63}$/.test(type)) continue;
    counts.set(type, (counts.get(type) || 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([type, count]) => ({ type, count }));
}

function captureActiveResourceDiagnostics(server, phase = 'unspecified') {
  const diagnostics = {
    phase,
    capturedAt: new Date().toISOString(),
    ipcChannelConnected: Boolean(process.connected),
    httpServerListening: Boolean(server?.listening),
    upgradedSocketCountAvailable: false,
    activeResourceTypeCounts: null,
    activeHandleTypeCounts: null,
    activeRequestTypeCounts: null,
  };
  try {
    if (typeof process.getActiveResourcesInfo === 'function') {
      diagnostics.activeResourceTypeCounts = countResourceTypes(
        process.getActiveResourcesInfo(),
        (type) => type,
      );
    }
  } catch { /* Resource summaries are diagnostic-only and must not block shutdown. */ }
  try {
    if (typeof process._getActiveHandles === 'function') {
      diagnostics.activeHandleTypeCounts = countResourceTypes(
        process._getActiveHandles(),
        (handle) => handle?.constructor?.name,
      );
    }
  } catch { /* Resource summaries are diagnostic-only and must not block shutdown. */ }
  try {
    if (typeof process._getActiveRequests === 'function') {
      diagnostics.activeRequestTypeCounts = countResourceTypes(
        process._getActiveRequests(),
        (request) => request?.constructor?.name,
      );
    }
  } catch { /* Resource summaries are diagnostic-only and must not block shutdown. */ }
  return diagnostics;
}

function formatStartupFailure(reason, diagnostics, output = '') {
  const fields = normalizeDiagnostics(diagnostics) || {};
  const details = Object.entries(fields).map(([key, value]) => `${key}=${value}`);
  const lines = String(output).replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/);
  const conflictIndex = lines.findIndex((line) => /another .*next dev server is already running/i.test(line));
  if (conflictIndex >= 0) {
    const lockLines = lines.slice(conflictIndex, conflictIndex + 10)
      .filter((line) => /another .*next dev server is already running|^\s*-\s*(Local|PID|Dir|Log):/i.test(line))
      .map((line) => redact(line.trim()));
    if (lockLines.length) details.push(`nextLockConflict=${lockLines.join(' | ')}`);
  }
  const summary = details.length ? ` Worker diagnostics: ${details.join('; ')}.` : '';
  return redact(String(reason)) + summary;
}

function applyEmergencyIsolatedDistDir(config) {
  config.distDirRoot = NEXT_DIST_DIR;
  config.distDir = NEXT_DEV_DIST_DIR;
  return config;
}

function applyEmergencyIsolatedDevConfig(config) {
  applyEmergencyIsolatedDistDir(config);
  const allowedDevOrigins = Array.isArray(config.allowedDevOrigins)
    ? config.allowedDevOrigins
    : [];
  if (!allowedDevOrigins.includes('127.0.0.1')) {
    config.allowedDevOrigins = [...allowedDevOrigins, '127.0.0.1'];
  }
  return config;
}

const EMERGENCY_DIAGNOSTIC_SIGNALS = new Set([
  'SIGABRT', 'SIGALRM', 'SIGBREAK', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGFPE', 'SIGHUP',
  'SIGILL', 'SIGINT', 'SIGIO', 'SIGIOT', 'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV',
  'SIGSTOP', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGUNUSED', 'SIGURG',
  'SIGUSR1', 'SIGUSR2', 'SIGVTALRM', 'SIGWINCH', 'SIGXCPU', 'SIGXFSZ',
]);

function classifyEmergencyDiagnosticLifecycle({
  workerCreated = false,
  startupAttempted = false,
  startResolved = false,
  startupRejected = false,
  readinessTimeoutObserved = false,
  stopRejected = false,
  snapshot = null,
} = {}) {
  const worker = snapshot && typeof snapshot === 'object' ? snapshot : null;
  const childExitConfirmed = worker?.childExitConfirmed === true;
  const childExitCode = childExitConfirmed && Number.isInteger(worker.childExitCode)
    && worker.childExitCode >= 0 && worker.childExitCode <= 255
    ? worker.childExitCode
    : null;
  const childExitSignal = childExitConfirmed && EMERGENCY_DIAGNOSTIC_SIGNALS.has(worker.childExitSignal)
    ? worker.childExitSignal
    : null;
  const stdioStatus = worker?.stdioCloseWaitStatus;
  const workerStdioCloseWaitStatus = ['confirmed', 'timed-out', 'not-awaited'].includes(stdioStatus)
    ? stdioStatus
    : null;
  const shutdownRequested = typeof worker?.gracefulShutdownRequestedAt === 'string'
    && worker.gracefulShutdownRequestedAt.length > 0;
  const shutdownAcknowledged = worker?.shutdownAcknowledged === true;
  const shutdownTimeoutExpired = worker?.shutdownTimeoutExpired === true;
  const terminationFallbackInvoked = worker?.terminationFallbackInvoked === true;
  const readyAcknowledged = worker?.readyAcknowledged === true && startResolved === true && startupRejected !== true;
  const startupFailureObserved = worker?.startupErrorObserved === true
    || (startupRejected === true && readinessTimeoutObserved !== true)
    || (!readyAcknowledged && childExitConfirmed && readinessTimeoutObserved !== true);
  const readinessFailureObserved = readinessTimeoutObserved === true;
  const workerExitFailureObserved = childExitConfirmed
    && (childExitCode !== 0 || childExitSignal !== null);
  const shutdownExpected = readyAcknowledged || shutdownRequested;
  const shutdownFailureObserved = stopRejected === true || (shutdownExpected && (
    !shutdownRequested || !shutdownAcknowledged || !childExitConfirmed || shutdownTimeoutExpired
    || terminationFallbackInvoked || workerStdioCloseWaitStatus !== 'confirmed'
  ));

  let outcome;
  if (!workerCreated) outcome = 'worker-create-failed';
  else if (!childExitConfirmed) outcome = 'worker-exit-unconfirmed';
  else if (shutdownFailureObserved) outcome = 'shutdown-failed';
  else if (workerExitFailureObserved) outcome = 'worker-exit-failed';
  else if (startupFailureObserved) outcome = 'startup-failed';
  else if (readinessFailureObserved) outcome = 'readiness-failed';
  else outcome = 'ready-and-stopped';

  const stage = outcome === 'ready-and-stopped'
    ? 'complete'
    : outcome === 'worker-create-failed'
      ? 'worker-create'
      : (outcome === 'startup-failed' || outcome === 'readiness-failed'
        || (outcome === 'worker-exit-failed' && !readyAcknowledged))
        ? 'worker-start'
        : 'worker-stop';

  return {
    outcome,
    stage,
    startupAttempted: startupAttempted === true,
    readyAcknowledged,
    startupFailureObserved,
    readinessFailureObserved,
    shutdownFailureObserved,
    shutdownOperationRejected: stopRejected === true,
    workerExitFailureObserved,
    shutdownRequested,
    shutdownAcknowledged,
    workerChildExitConfirmed: childExitConfirmed,
    workerChildExitCode: childExitCode,
    workerChildExitSignal: childExitSignal,
    workerStdioCloseWaitStatus,
    shutdownTimeoutExpired,
    terminationFallbackInvoked,
  };
}

function createEmergencyNextProcess({
  cwd = process.cwd(),
  env = process.env,
  forkChild = fork,
  startupTimeoutMs = 90000,
  shutdownTimeoutMs = 10000,
  stdioCloseTimeoutMs = 1000,
  diagnoseRequiredServerFiles = false,
  capturePatientProfileRequestErrors = false,
  onUnexpectedExit = () => {},
} = {}) {
  const childEnv = { ...env };
  const expectedRequiredServerFilesPath = path.resolve(cwd, NEXT_DEV_DIST_DIR, 'required-server-files.json');
  delete childEnv.HMS_MIGRATION_TEST_PROVISIONING_URL;
  delete childEnv[PATIENT_VISIT_REQUEST_ERROR_ENV];
  if (capturePatientProfileRequestErrors === true) childEnv[PATIENT_VISIT_REQUEST_ERROR_ENV] = '1';
  const workerArgs = ['--worker'];
  if (diagnoseRequiredServerFiles === true) workerArgs.push('--diagnose-required-server-files');
  const child = forkChild(__filename, workerArgs, {
    cwd,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  let output = '';
  const nextServerOutputDiagnostics = createEmergencyNextOutputDiagnostics();
  let workerDiagnostics = {
    workerScript: path.resolve(__dirname, 'emergency-triage-next-process.cjs'),
    workingDirectory: path.resolve(cwd),
    intendedDistDir: NEXT_DIST_DIR,
  };
  let state = 'starting';
  let readyAcknowledged = false;
  let startupFailureDiagnostics = null;
  let startupFailureSummaryStatus = 'unavailable';
  let startupErrorObserved = false;
  let startupErrorMessageReceived = false;
  let exitInfo;
  let unexpectedExit;
  let shutdownErrorMessage;
  const shutdownDiagnostics = {
    gracefulShutdownRequestedAt: null,
    shutdownAcknowledged: false,
    shutdownAcknowledgedAt: null,
    shutdownError: null,
    activeResourceDiagnostics: null,
    activeResourceSnapshots: [],
    patientProfileHttpDiagnostics: null,
    patientProfileRequestErrors: null,
    shutdownTimeoutExpired: false,
    terminationFallbackInvoked: false,
    terminationFallbackError: null,
    childExitConfirmed: false,
    childExitCode: null,
    childExitSignal: null,
    childExitedAt: null,
    pendingCleanupStep: null,
    requiredServerFilesAccessCount: 0,
    requiredServerFilesAccesses: [],
    stdioCloseObserved: false,
    stdioClosedAt: null,
    stdioCloseWaitStatus: 'not-awaited',
  };
  function shutdownSnapshot() {
    return {
      ...shutdownDiagnostics,
      readyAcknowledged,
      startupErrorObserved,
      startupErrorMessageReceived,
      startupFailureSummaryStatus,
      startupFailureDiagnostics: startupFailureDiagnostics ? { ...startupFailureDiagnostics } : null,
      nextServerOutputDiagnostics: nextServerOutputDiagnostics.snapshot({
        patientProfileHttpDiagnostics: shutdownDiagnostics.patientProfileHttpDiagnostics,
      }),
      activeResourceSnapshots: shutdownDiagnostics.activeResourceSnapshots.slice(),
      requiredServerFilesAccesses: shutdownDiagnostics.requiredServerFilesAccesses.slice(),
    };
  }
  function shutdownFailure(message) {
    const error = new Error(message + ' Shutdown diagnostics: ' + JSON.stringify(shutdownSnapshot()));
    error.shutdownDiagnostics = shutdownSnapshot();
    return error;
  }
  let readySettled = false;
  let stopRequested = false;
  let startupTimer;
  let resolveReady;
  let rejectReady;
  let resolveShutdownOutcome;
  const shutdownOutcomePromise = new Promise((resolve) => { resolveShutdownOutcome = resolve; });
  let stdioCloseInfo;
  let resolveStdioClose;
  const stdioClosePromise = new Promise((resolve) => { resolveStdioClose = resolve; });
  let stdioCloseWaitPromise;
  const readyPromise = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exitInfo = { code, signal };
      shutdownDiagnostics.childExitConfirmed = true;
      shutdownDiagnostics.childExitCode = code;
      shutdownDiagnostics.childExitSignal = signal;
      shutdownDiagnostics.childExitedAt = new Date().toISOString();
      resolve(exitInfo);
      if (!readyAcknowledged && startupFailureDiagnostics) {
        startupFailureDiagnostics = mergeStartupFailureExit(startupFailureDiagnostics, code, signal);
      }
      if (state === 'starting') {
        state = 'startup-failed';
        startupFailureDiagnostics = mergeStartupFailureExit(startupFailureDiagnostics, code, signal);
        settleReady(new Error(
          formatStartupFailure(
            'Emergency Next child exited before readiness (code=' + code + ', signal=' + signal + ').',
            workerDiagnostics,
            output,
          ),
        ));
      } else if (state === 'ready' && !stopRequested) {
        state = 'exited';
        unexpectedExit = new Error(
          formatStartupFailure(
            'Emergency Next child exited unexpectedly (code=' + code + ', signal=' + signal + ').',
            workerDiagnostics,
            output,
          ),
        );
        onUnexpectedExit(unexpectedExit);
      }
    });
  });

  function settleReady(error, value) {
    if (readySettled) return;
    readySettled = true;
    if (startupTimer) clearTimeout(startupTimer);
    if (error) rejectReady(error);
    else resolveReady(value);
  }

  child.stdout?.on('data', (chunk) => {
    output = appendTail(output, chunk);
    nextServerOutputDiagnostics.observe('stdout', chunk);
  });
  child.stderr?.on('data', (chunk) => {
    output = appendTail(output, chunk);
    nextServerOutputDiagnostics.observe('stderr', chunk);
  });
  child.once('close', (code, signal) => {
    stdioCloseInfo = { code, signal };
    shutdownDiagnostics.stdioCloseObserved = true;
    shutdownDiagnostics.stdioClosedAt = new Date().toISOString();
    resolveStdioClose(stdioCloseInfo);
  });
  child.on('message', (message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'shutdown-progress') {
      if (message.state === 'starting' && typeof message.step === 'string') {
        shutdownDiagnostics.pendingCleanupStep = message.step;
      } else if (message.state === 'completed'
        && shutdownDiagnostics.pendingCleanupStep === message.step) {
        shutdownDiagnostics.pendingCleanupStep = null;
      }
      return;
    }
    if (message.type === 'stopped') {
      shutdownDiagnostics.shutdownAcknowledged = true;
      shutdownDiagnostics.shutdownAcknowledgedAt = new Date().toISOString();
      shutdownDiagnostics.activeResourceDiagnostics = normalizeActiveResourceDiagnostics(
        message.activeResourceDiagnostics,
      );
      const httpDiagnostics = normalizePatientVisitWorkerHttpDiagnostics(
        message.additionalDiagnostics?.patientProfileHttpDiagnostics,
      );
      if (httpDiagnostics) shutdownDiagnostics.patientProfileHttpDiagnostics = httpDiagnostics;
      const requestErrors = normalizePatientVisitRequestErrorDiagnostics(
        message.additionalDiagnostics?.patientProfileRequestErrors,
      );
      if (requestErrors) shutdownDiagnostics.patientProfileRequestErrors = requestErrors;
      shutdownDiagnostics.pendingCleanupStep = null;
      resolveShutdownOutcome('stopped');
      return;
    }
    if (message.type === 'resource-snapshot') {
      const snapshot = normalizeActiveResourceDiagnostics(message.activeResourceDiagnostics);
      if (snapshot) shutdownDiagnostics.activeResourceSnapshots.push(snapshot);
      return;
    }
    if (message.type === 'patient-profile-http-diagnostics') {
      shutdownDiagnostics.patientProfileHttpDiagnostics = normalizePatientVisitWorkerHttpDiagnostics(
        message.diagnostics,
      );
      return;
    }
    if (message.type === 'required-server-files-access') {
      const diagnostic = normalizeRequiredServerFilesAccess(
        message.diagnostic,
        expectedRequiredServerFilesPath,
      );
      if (diagnostic) {
        shutdownDiagnostics.requiredServerFilesAccessCount += 1;
        if (shutdownDiagnostics.requiredServerFilesAccesses.length < 8) {
          shutdownDiagnostics.requiredServerFilesAccesses.push(diagnostic);
        }
      }
      return;
    }
    if (message.type === 'shutdown-error') {
      shutdownErrorMessage = redact(message.message);
      shutdownDiagnostics.shutdownError = shutdownErrorMessage;
      const httpDiagnostics = normalizePatientVisitWorkerHttpDiagnostics(
        message.additionalDiagnostics?.patientProfileHttpDiagnostics,
      );
      if (httpDiagnostics) shutdownDiagnostics.patientProfileHttpDiagnostics = httpDiagnostics;
      const requestErrors = normalizePatientVisitRequestErrorDiagnostics(
        message.additionalDiagnostics?.patientProfileRequestErrors,
      );
      if (requestErrors) shutdownDiagnostics.patientProfileRequestErrors = requestErrors;
      resolveShutdownOutcome('error');
      return;
    }
    if (message.type === 'diagnostic') {
      workerDiagnostics = normalizeDiagnostics(message.diagnostics) || workerDiagnostics;
      return;
    }
    if (message.type === 'startup-error') {
      startupErrorObserved = true;
      startupErrorMessageReceived = true;
      const validatedSummary = validateStartupFailureSummary(message.startupFailureDiagnostics);
      startupFailureSummaryStatus = validatedSummary.status;
      const suppliedSummary = validatedSummary.summary;
      startupFailureDiagnostics = normalizeStartupFailureSummary({
        ...(startupFailureDiagnostics || {}),
        ...suppliedSummary,
        readyAcknowledged: false,
        ...(exitInfo ? { childExitCode: exitInfo.code, childExitSignal: exitInfo.signal } : {}),
      });
      state = 'startup-failed';
      workerDiagnostics = normalizeDiagnostics(message.diagnostics) || workerDiagnostics;
      settleReady(new Error(formatStartupFailure(
        'Emergency Next child startup failed: ' + redact(message.message),
        workerDiagnostics,
        output,
      )));
      return;
    }
    if (message.type !== 'ready' || state !== 'starting') return;
    if (path.normalize(String(message.distDir)) !== path.normalize(NEXT_DEV_DIST_DIR)) {
      startupErrorObserved = true;
      state = 'startup-failed';
      startupFailureDiagnostics = createStartupFailureSummary(new Error('Unexpected isolated output directory.'));
      settleReady(new Error(
        formatStartupFailure(
          'Emergency Next child resolved an unexpected distDir: '
            + redact(message.distDir) + '; expected ' + NEXT_DEV_DIST_DIR + '.',
          workerDiagnostics,
          output,
        ),
      ));
      return;
    }
    state = 'ready';
    readyAcknowledged = true;
    nextServerOutputDiagnostics.setPhase('request');
    settleReady(null, {
      base: 'http://127.0.0.1:' + Number(message.port),
      port: Number(message.port),
      distDir: message.distDir,
      diagnostics: workerDiagnostics,
    });
  });
  child.on('error', (error) => {
    startupErrorObserved = true;
    state = 'startup-failed';
    startupFailureDiagnostics = createStartupFailureSummary(error);
    settleReady(new Error(formatStartupFailure(
      'Emergency Next child could not start: ' + redact(error.message),
      workerDiagnostics,
      output,
    )));
  });

  function waitForStdioClose(timeoutMs = stdioCloseTimeoutMs) {
    if (stdioCloseWaitPromise) return stdioCloseWaitPromise;
    stdioCloseWaitPromise = (async () => {
      if (stdioCloseInfo) {
        shutdownDiagnostics.stdioCloseWaitStatus = 'confirmed';
        return true;
      }
      let timer;
      const closed = await Promise.race([
        stdioClosePromise.then(() => true),
        new Promise((resolve) => {
          const boundedTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : 0;
          timer = setTimeout(() => resolve(false), boundedTimeoutMs);
        }),
      ]);
      clearTimeout(timer);
      shutdownDiagnostics.stdioCloseWaitStatus = closed ? 'confirmed' : 'timed-out';
      return closed;
    })();
    return stdioCloseWaitPromise;
  }

  return {
    child,
    start() {
      if (!startupTimer && state === 'starting') {
        startupTimer = setTimeout(() => {
          state = 'startup-failed';
          startupFailureDiagnostics = startupFailureDiagnostics
            ? normalizeStartupFailureSummary(startupFailureDiagnostics)
            : normalizeStartupFailureSummary(null);
          settleReady(new Error(
            formatStartupFailure(
              'Emergency Next child did not become ready within ' + startupTimeoutMs + 'ms.',
              workerDiagnostics,
              output,
            ),
          ));
        }, startupTimeoutMs);
        startupTimer.unref?.();
      }
      return readyPromise;
    },
    assertRunning() {
      if (unexpectedExit) throw unexpectedExit;
      if (exitInfo && state !== 'ready') {
        throw new Error('Emergency Next child is not running.');
      }
      return true;
    },
    async stop() {
      if (startupTimer) clearTimeout(startupTimer);
      if (exitInfo) {
        await waitForStdioClose(Math.min(stdioCloseTimeoutMs, shutdownTimeoutMs));
        return shutdownSnapshot();
      }

      stopRequested = true;
      nextServerOutputDiagnostics.setPhase('shutdown');
      shutdownDiagnostics.gracefulShutdownRequestedAt = new Date().toISOString();
      if (child.connected) {
        child.send({ type: 'shutdown' }, () => {});
      }
      const gracefulShutdownDeadline = Date.now() + shutdownTimeoutMs;
      let shutdownTimer;
      const stopped = await Promise.race([
        Promise.all([exitPromise, shutdownOutcomePromise]).then(() => true),
        new Promise((resolve) => { shutdownTimer = setTimeout(() => resolve(false), shutdownTimeoutMs); }),
      ]);
      clearTimeout(shutdownTimer);
      if (!stopped) shutdownDiagnostics.shutdownTimeoutExpired = true;
      if (!stopped && !exitInfo) {
        shutdownDiagnostics.terminationFallbackInvoked = true;
        try {
          child.kill();
        } catch (error) {
          shutdownDiagnostics.terminationFallbackError = redact(error.message);
        }
        const fallbackDeadline = Date.now() + 3000;
        let terminationTimer;
        const terminated = await Promise.race([
          exitPromise.then(() => true),
          new Promise((resolve) => { terminationTimer = setTimeout(() => resolve(false), 3000); }),
        ]);
        clearTimeout(terminationTimer);
        if (!terminated) {
          shutdownDiagnostics.stdioCloseWaitStatus = 'timed-out';
          throw shutdownFailure('Emergency Next child did not exit after its shutdown timeout.');
        }
        await waitForStdioClose(Math.min(stdioCloseTimeoutMs, Math.max(0, fallbackDeadline - Date.now())));
      } else if (exitInfo) {
        await waitForStdioClose(Math.min(stdioCloseTimeoutMs, Math.max(0, gracefulShutdownDeadline - Date.now())));
      }
      if (state === 'ready' && (exitInfo?.code !== 0 || !shutdownDiagnostics.shutdownAcknowledged || shutdownErrorMessage)) {
        throw shutdownFailure(
          'Emergency Next child did not complete a successful acknowledged shutdown (code='
          + exitInfo?.code + ', signal=' + exitInfo?.signal + ', acknowledged='
          + shutdownDiagnostics.shutdownAcknowledged + ').'
          + (shutdownErrorMessage ? ' Child shutdown error: ' + shutdownErrorMessage : ''),
        );
      }
      return shutdownSnapshot();
    },
  };
}

function installLocalDisposablePgGuard() {
  const Module = require('node:module');
  const originalLoad = Module._load;
  let pgModulePatched = false;
  Module._load = function loadWithLocalDatabaseAdapter(request, parent, isMain) {
    const loaded = originalLoad.call(this, request, parent, isMain);
    if (request !== 'pg' || pgModulePatched) return loaded;
    pgModulePatched = true;
    const Pool = loaded.Pool;
    loaded.Pool = class LocalDisposableOnlyPool extends Pool {
      constructor(config = {}) {
        const connectionString = typeof config === 'string' ? config : config.connectionString;
        const parsed = connectionString ? new URL(connectionString) : null;
        const host = parsed?.hostname ?? config.host;
        const port = Number(parsed?.port || config.port || 5432);
        const database = parsed ? decodeURIComponent(parsed.pathname.replace(/^\//, '')) : config.database;
        const expectedUrl = process.env.DATABASE_URL;
        const expectedTarget = process.env.HMS_DISPOSABLE_POSTGRES_TARGET;
        const expected = expectedUrl ? new URL(expectedUrl) : null;
        if (!parsed || !expected || connectionString !== expectedUrl
          || host !== '127.0.0.1' || port !== 5433
          || !/^hms_migration_runner_test_[a-z0-9_]+$/.test(database)
          || database !== expectedTarget
          || expected.hostname !== host || Number(expected.port) !== port
          || decodeURIComponent(expected.pathname.replace(/^\//, '')) !== database) {
          throw new Error('Local Emergency/Triage adapter blocked a non-disposable PostgreSQL target.');
        }
        const options = typeof config === 'string' ? { connectionString: config } : config;
        super({ ...options, ssl: false, max: 5, idleTimeoutMillis: 500, connectionTimeoutMillis: 3000 });
      }
    };
    return loaded;
  };
}

async function closeWorkerResources({
  server,
  app,
  typeGeneration,
  typeConfigIsolation,
  onStep = async () => {},
  onResourceSnapshot = async () => {},
}) {
  const errors = [];
  async function captureSnapshot(phase) {
    try { await onResourceSnapshot(phase); } catch { /* Diagnostics must never prevent shutdown. */ }
  }
  async function runStep(step, operation) {
    await onStep({ step, state: 'starting' });
    try { await operation(); } catch (error) { errors.push(error); }
    finally { await onStep({ step, state: 'completed' }); }
  }
  if (server?.listening) {
    await runStep('http-server-close', () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }));
  }
  if (app) await runStep('next-app-close', async () => {
    await captureSnapshot('before-app-close');
    await app.close();
    await captureSnapshot('after-app-close-and-cleanup-listeners');
  });
  if (typeGeneration) {
    await runStep('type-generation-drain', async () => {
      await typeGeneration.waitForIdle();
      typeGeneration.assertNoWriteFailures();
    });
  }
  if (typeConfigIsolation) {
    await runStep('type-config-isolation-drain', async () => {
      await typeConfigIsolation.waitForIdle();
      typeConfigIsolation.assertNoWriteFailures();
    });
    await runStep('type-config-isolation-dispose', () => typeConfigIsolation.dispose());
  }
  if (typeGeneration) {
    await runStep('type-generation-instrumentation-dispose', () => typeGeneration.dispose());
  }
  if (global.pgPool) await runStep('pg-pool-close', () => global.pgPool.end());
  await new Promise((resolve) => setImmediate(resolve));
  await captureSnapshot('after-one-event-loop-turn');
  if (errors.length) throw new AggregateError(errors, 'Emergency Next child shutdown failed.');
}

async function runWorker() {
  installLocalDisposablePgGuard();
  const dir = process.cwd();
  const diagnoseRequiredServerFiles = process.argv.includes('--diagnose-required-server-files');
  let requiredServerFilesDiagnostic = {
    enabled: diagnoseRequiredServerFiles,
    installed: false,
  };
  if (diagnoseRequiredServerFiles) {
    const installation = installRequiredServerFilesDiagnostic({
      enabled: true,
      distDir: path.resolve(process.cwd(), NEXT_DEV_DIST_DIR),
      onDiagnostic(diagnostic) {
        try {
          if (process.connected) process.send({ type: 'required-server-files-access', diagnostic });
        } catch { /* Optional diagnostics must not affect the worker operation. */ }
      },
    });
    requiredServerFilesDiagnostic = {
      enabled: true,
      installed: installation.installed,
      ...(installation.targetPath ? { path: installation.targetPath } : {}),
    };
  }
  let typeGeneration;
  let typeConfigIsolation;
  let app;
  let server;
  let shutdownPromise;
  const patientProfileHttpDiagnostics = createPatientVisitWorkerHttpDiagnostics();
  const capturePatientProfileRequestErrors = process.env[PATIENT_VISIT_REQUEST_ERROR_ENV] === '1';
  const patientProfileRequestErrors = createPatientVisitRequestErrorDiagnostics({
    enabled: capturePatientProfileRequestErrors,
  });
  if (capturePatientProfileRequestErrors) {
    globalThis[Symbol.for(REQUEST_ERROR_RECORDER_SYMBOL)] = patientProfileRequestErrors.record;
    globalThis[Symbol.for(REQUEST_ERROR_LIFECYCLE_SYMBOL)] = patientProfileRequestErrors;
  }
  let diagnostics = {
    workerScript: __filename,
    workingDirectory: dir,
    intendedDistDir: NEXT_DIST_DIR,
  };

  async function shutdown() {
    if (!shutdownPromise) {
      patientProfileHttpDiagnostics.markWorkerShutdown();
      try {
        void sendWorkerMessage({
          type: 'patient-profile-http-diagnostics',
          diagnostics: patientProfileHttpDiagnostics.snapshot(),
        });
      } catch { /* Diagnostic reporting must not delay or prevent cleanup. */ }
      shutdownPromise = closeWorkerResources({
        server,
        app,
        typeGeneration,
        typeConfigIsolation,
        onStep: (progress) => sendWorkerMessage({ type: 'shutdown-progress', ...progress }),
        onResourceSnapshot: (phase) => sendWorkerMessage({
          type: 'resource-snapshot',
          activeResourceDiagnostics: captureActiveResourceDiagnostics(server, phase),
        }),
      });
    }
    return shutdownPromise;
  }

  process.on('message', createWorkerShutdownHandler({
    shutdown,
    captureDiagnostics: () => captureActiveResourceDiagnostics(server, 'shutdown-acknowledgement'),
    captureAdditionalDiagnostics: () => ({
      patientProfileHttpDiagnostics: patientProfileHttpDiagnostics.snapshot(),
      ...(capturePatientProfileRequestErrors
        ? { patientProfileRequestErrors: patientProfileRequestErrors.snapshot() }
        : {}),
    }),
  }));

  try {
    typeGeneration = installEmergencyNextTypeGenerationSerialization({
      enabled: true,
      distDir: path.resolve(dir, NEXT_DEV_DIST_DIR),
    });
    const next = require('next');
    const loadConfig = require('next/dist/server/config').default;
    const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');
    // This worker is isolated from the parent, so don't inherit a serialized
    // standalone config that could mask the current project's next.config.
    delete process.env.__NEXT_PRIVATE_STANDALONE_CONFIG;
    const projectConfig = await loadConfig(PHASE_DEVELOPMENT_SERVER, dir, { silent: true });
    const originalProjectDistDir = projectConfig.distDir;
    const originalProjectDistDirRoot = projectConfig.distDirRoot || projectConfig.distDir;
    // Next's router initialization reuses this phase/directory/process config
    // cache entry. Mutate that cached object so app.prepare() sees the isolated
    // output directory on its subsequent config lookup.
    const resolvedConfig = applyEmergencyIsolatedDevConfig(projectConfig);
    typeConfigIsolation = installEmergencyNextTypeConfigIsolation({
      enabled: true,
      projectDir: dir,
      distDir: path.resolve(dir, resolvedConfig.distDir),
      config: resolvedConfig,
    });
    diagnostics = {
      workerScript: __filename,
      workingDirectory: dir,
      intendedDistDir: NEXT_DIST_DIR,
      configLoaderExport: 'next/dist/server/config.default',
      originalProjectDistDir,
      projectResolvedDistDirRoot: originalProjectDistDirRoot,
      resolvedDistDirRoot: resolvedConfig.distDirRoot,
      resolvedDevDistDir: resolvedConfig.distDir,
      lockDistDirEnabled: Boolean(resolvedConfig.experimental?.lockDistDir),
      expectedLockPath: path.resolve(dir, resolvedConfig.distDir, 'lock'),
      typeConfigIsolation: typeConfigIsolation.snapshot(),
      requiredServerFilesDiagnostic,
    };
    await sendWorkerMessage({ type: 'diagnostic', diagnostics });
    if (path.normalize(resolvedConfig.distDir) !== path.normalize(NEXT_DEV_DIST_DIR)) {
      throw new Error(
        'Next resolved distDir ' + resolvedConfig.distDir
        + '; expected ' + NEXT_DEV_DIST_DIR,
      );
    }
    app = next({ dev: true, dir, quiet: true });
    await app.prepare();
    diagnostics = {
      ...diagnostics,
      typeGeneration: await typeGeneration.waitForGenerationComplete(),
    };
    await sendWorkerMessage({ type: 'diagnostic', diagnostics });
    server = http.createServer(wrapPatientVisitRequestHandler(
      app.getRequestHandler(),
      patientProfileHttpDiagnostics,
    ));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    await sendWorkerMessage({
      type: 'ready',
      port: server.address().port,
      distDir: resolvedConfig.distDir,
      diagnostics,
    });
  } catch (error) {
    if (typeGeneration) diagnostics = { ...diagnostics, typeGeneration: typeGeneration.snapshot() };
    await sendWorkerMessage({
      type: 'startup-error',
      message: redact(error.message),
      startupFailureDiagnostics: createStartupFailureSummary(error),
      diagnostics,
    });
    try { await shutdown(); } catch {}
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  }
}

if (require.main === module && process.argv[2] === '--worker') {
  runWorker();
}

module.exports = {
  applyEmergencyIsolatedDistDir,
  applyEmergencyIsolatedDevConfig,
  captureActiveResourceDiagnostics,
  classifyEmergencyDiagnosticLifecycle,
  closeWorkerResources,
  createStartupFailureSummary,
  createEmergencyNextProcess,
  createEmergencyNextOutputDiagnostics,
  normalizeEmergencyNextOutputDiagnostics,
  createWorkerShutdownHandler,
  finishWorkerShutdown,
  normalizeActiveResourceDiagnostics,
  normalizeRequiredServerFilesAccess,
  normalizePatientVisitRequestErrorDiagnostics,
  installEmergencyNextTypeConfigIsolation,
  createPatientVisitWorkerHttpDiagnostics,
  normalizePatientVisitWorkerHttpDiagnostics,
  wrapPatientVisitRequestHandler,
};
