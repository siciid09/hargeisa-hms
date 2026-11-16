const SENSITIVE_KEY = /(?:password|passwd|secret|token|credential|authorization|private.?key|api.?key|(?:^|[_-])key$)/i;

function redactString(value) {
  return value
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'<>]+/gi, '$1[redacted]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1[redacted]@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]+={0,2}/gi, '$1[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted token]')
    .replace(/((?:password|passwd|secret|token|credential|authorization|[A-Z0-9_]*_KEY)=)[^&\s]+/gi, '$1[redacted]');
}

function describeEmergencyApiResponse({
  status,
  contentType,
  body,
  bodyText,
  bodyReadError = false,
  jsonParseError = false,
} = {}) {
  const safeContentType = redactString(String(contentType || 'missing')).slice(0, 120);
  let bodyDescription;

  if (bodyReadError) {
    bodyDescription = 'body unreadable';
  } else if (typeof bodyText !== 'string' || bodyText.trim() === '') {
    bodyDescription = 'empty body';
  } else if (/(?:^|\/)json(?:\s*;|$)|\+json(?:\s*;|$)/i.test(safeContentType) && !jsonParseError && body && typeof body === 'object') {
    const selected = {};
    for (const key of ['code', 'message']) {
      if (Object.hasOwn(body, key)) selected[key] = body[key];
    }
    if (Object.hasOwn(body, 'error')) {
      const error = body.error;
      if (error && typeof error === 'object' && !Array.isArray(error)) {
        const nested = {};
        for (const key of ['code', 'message', 'error']) {
          if (Object.hasOwn(error, key)) nested[key] = error[key];
        }
        selected.error = Object.keys(nested).length ? nested : error;
      } else {
        selected.error = error;
      }
    }
    const safeBody = redactDiagnostic(Object.keys(selected).length ? selected : body);
    const serialized = JSON.stringify(safeBody);
    bodyDescription = `${Object.keys(selected).length ? 'JSON error fields' : 'JSON body preview'}=${serialized.slice(0, 500)}`;
  } else {
    const preview = redactString(bodyText).replace(/\s+/g, ' ').slice(0, 500);
    bodyDescription = `${jsonParseError ? 'JSON parse failed; ' : ''}body preview=${preview}`;
  }

  return `HTTP ${Number.isInteger(status) ? status : 'unknown'}; Content-Type=${safeContentType}; ${bodyDescription}`;
}

function redactDiagnostic(value, key = '') {
  if (SENSITIVE_KEY.test(key)) return '[redacted]';
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redactDiagnostic(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [
      entryKey,
      redactDiagnostic(entryValue, entryKey),
    ]));
  }
  return value;
}

function recordEmergencyBrowserVerificationFailure(checks, detail) {
  if (!Array.isArray(checks)) throw new TypeError('Browser verification checks must be an array.');

  const name = 'browser direct /emergency workspace';
  const existingFailure = checks.find((check) => check?.name === name && check.status === 'FAIL');
  if (existingFailure) return { recorded: false, check: existingFailure };

  const check = checks.find((entry) => entry?.name === name);
  if (check) {
    check.status = 'FAIL';
    check.detail = String(detail ?? 'Authenticated Emergency workspace and clinical history did not appear.');
    return { recorded: true, check };
  }

  const failure = {
    name,
    status: 'FAIL',
    detail: String(detail ?? 'Authenticated Emergency workspace and clinical history did not appear.'),
  };
  checks.push(failure);
  return { recorded: true, check: failure };
}

const EMERGENCY_TRIAGE_RENDER_FRAGMENTS = Object.freeze([
  'Triage assessment',
  'Triage history',
  'finalized',
]);

function inspectEmergencyTriageRenderText(visibleText) {
  const text = typeof visibleText === 'string' ? visibleText : '';
  const comparableText = text.toLowerCase();
  const fragmentPresence = Object.fromEntries(
    EMERGENCY_TRIAGE_RENDER_FRAGMENTS.map((fragment) => [fragment, comparableText.includes(fragment.toLowerCase())]),
  );
  const missingFragments = EMERGENCY_TRIAGE_RENDER_FRAGMENTS.filter((fragment) => !fragmentPresence[fragment]);

  return { fragmentPresence, missingFragments };
}

const EMERGENCY_DISPOSITION_RENDER_FRAGMENTS = Object.freeze([
  'Disposition',
  'Request disposition',
]);

function inspectEmergencyDispositionRenderText(visibleText) {
  const text = typeof visibleText === 'string' ? visibleText : '';
  const comparableLines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim().toLowerCase());
  const fragmentPresence = Object.fromEntries(
    EMERGENCY_DISPOSITION_RENDER_FRAGMENTS.map((fragment) => [fragment, comparableLines.includes(fragment.toLowerCase())]),
  );
  const missingFragments = EMERGENCY_DISPOSITION_RENDER_FRAGMENTS.filter((fragment) => !fragmentPresence[fragment]);

  return { fragmentPresence, missingFragments };
}

function inspectEmergencyReadOnlyPermissionsText(visibleText) {
  const text = typeof visibleText === 'string' ? visibleText : '';
  const fragmentPresence = {
    'Active emergency queue': text.includes('Active emergency queue'),
    'read-only permission message': text.includes('does not have permission to create triage assessments'),
    'Register an arrival': text.includes('Register an arrival'),
    'Request disposition': text.includes('Request disposition'),
  };
  const predicateResults = {
    queueTextPresent: fragmentPresence['Active emergency queue'],
    readOnlyPermissionMessagePresent: fragmentPresence['read-only permission message'],
    registerArrivalAbsent: !fragmentPresence['Register an arrival'],
    requestDispositionAbsent: !fragmentPresence['Request disposition'],
  };
  const failedPredicates = Object.entries(predicateResults)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);

  return { fragmentPresence, predicateResults, failedPredicates };
}

function buildEmergencyDiagnosticResult({
  status,
  localTarget = null,
  checks = [],
  browserDiagnostics = null,
  nextShutdownDiagnostics = null,
  cleanupDiagnostics = null,
  disposableDatabaseCleanup = null,
  error,
} = {}) {
  const failures = checks.filter((check) => check.status === 'FAIL');
  const blocked = checks.filter((check) => check.status === 'BROWSER_ENVIRONMENT_BLOCKED');
  const passed = checks.filter((check) => check.status === 'PASS');
  return redactDiagnostic({
    status: status || (failures.length ? 'FAIL' : blocked.length ? 'COMPLETE_WITH_ENVIRONMENT_LIMITATION' : 'PASS'),
    localTarget,
    checkCount: checks.length,
    passed: passed.length,
    checks,
    blocked,
    failures,
    browserDiagnostics,
    nextShutdownDiagnostics,
    cleanupDiagnostics,
    disposableDatabaseCleanup,
    syntheticRowsRetained: false,
    remoteConnections: 0,
    ...(error === undefined ? {} : { error }),
  });
}

module.exports = {
  buildEmergencyDiagnosticResult,
  describeEmergencyApiResponse,
  inspectEmergencyDispositionRenderText,
  inspectEmergencyReadOnlyPermissionsText,
  inspectEmergencyTriageRenderText,
  recordEmergencyBrowserVerificationFailure,
};
