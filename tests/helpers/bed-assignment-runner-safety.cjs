'use strict';

const EXPECTED_CLUSTER = 'C:\\pgsql\\hms-test-data';
const EXPECTED_EXECUTABLE = 'C:\\pgsql\\bin\\postgres.exe';
const REQUIRED_CHECKS = [
  'PG_VERSION',
  'postmaster.pid identity and epoch start',
  'pg_ctl status',
  'pg_isready',
  'Get-Process executable and start time',
  'CIM path command line and start time',
  'Get-NetTCPConnection listener',
  'netstat listener agreement',
];

function normalizedWindowsPath(value) {
  return typeof value === 'string'
    ? value.trim().replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
    : '';
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return NaN;
  return Date.parse(value);
}

function validateIdentityReceipt(receipt, { now = Date.now() } = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return { valid: false, failedChecks: ['receipt'] };
  }
  const identity = receipt.identity;
  const generatedAt = timestamp(receipt.generatedAtUtc);
  if (receipt.allPassed !== true) failures.push('allPassed');
  if (!Number.isFinite(generatedAt) || Math.abs(now - generatedAt) > 60_000) failures.push('receiptFreshness');
  if (!identity || typeof identity !== 'object') failures.push('identity');
  else {
    if (normalizedWindowsPath(identity.clusterPath) !== normalizedWindowsPath(EXPECTED_CLUSTER)) failures.push('PGDATA');
    if (identity.version !== '17') failures.push('PostgreSQLVersion');
    if (normalizedWindowsPath(identity.executable) !== normalizedWindowsPath(EXPECTED_EXECUTABLE)) failures.push('PostgreSQLExecutable');
    if (!Number.isSafeInteger(identity.pid) || identity.pid <= 0) failures.push('PID');
    if (identity.port !== 5433 || identity.listenAddress !== '127.0.0.1') failures.push('LoopbackListener');
    if (identity.commandLineReferencesCluster !== true) failures.push('ProcessDataDirectory');
    const pidFileStart = timestamp(identity.pidFileStartUtc);
    const processStart = timestamp(identity.processStartUtc);
    if (!Number.isFinite(pidFileStart) || !Number.isFinite(processStart)
      || Math.abs(pidFileStart - processStart) > 5_000) failures.push('PIDStartTime');
  }
  const checks = Array.isArray(receipt.checks) ? receipt.checks : [];
  for (const name of REQUIRED_CHECKS) {
    const matches = checks.filter((check) => check?.name === name);
    if (matches.length !== 1 || matches[0]?.passed !== true) failures.push(name);
  }
  return { valid: failures.length === 0, failedChecks: [...new Set(failures)] };
}

function validateRegressionSummary({ output, exitCode, expectedCount }) {
  const text = String(output ?? '');
  const count = Number.isSafeInteger(expectedCount) && expectedCount > 0 ? expectedCount : -1;
  const checks = [
    ['exitCode', exitCode === 0],
    ['tests', new RegExp(`^# tests ${count}\\s*$`, 'm').test(text)],
    ['pass', new RegExp(`^# pass ${count}\\s*$`, 'm').test(text)],
    ['fail', /^# fail 0\s*$/m.test(text)],
    ['skipped', /^# skipped 0\s*$/m.test(text)],
  ];
  const failedChecks = checks.filter(([, passed]) => !passed).map(([name]) => name);
  return { valid: count > 0 && failedChecks.length === 0, failedChecks };
}

function integrationMayStart({ receiptValid, parentReadinessPassed, regressionValid }) {
  return receiptValid === true && parentReadinessPassed === true && regressionValid === true;
}

module.exports = {
  EXPECTED_CLUSTER,
  EXPECTED_EXECUTABLE,
  integrationMayStart,
  validateIdentityReceipt,
  validateRegressionSummary,
};

if (require.main === module) {
  const mode = process.argv[2];
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { input += chunk; });
  process.stdin.on('end', () => {
    try {
      const payload = JSON.parse(input);
      const result = mode === 'receipt'
        ? validateIdentityReceipt(payload.receipt)
        : mode === 'regression'
          ? validateRegressionSummary(payload)
          : mode === 'authorize'
            ? { valid: integrationMayStart(payload), failedChecks: Object.entries({
              receiptValid: payload.receiptValid === true,
              parentReadinessPassed: payload.parentReadinessPassed === true,
              regressionValid: payload.regressionValid === true,
            }).filter(([, passed]) => !passed).map(([name]) => name) }
          : null;
      if (!result) throw new Error('Unsupported validation mode.');
      process.stdout.write(JSON.stringify(result));
      process.exitCode = result.valid ? 0 : 1;
    } catch {
      process.stdout.write(JSON.stringify({ valid: false, failedChecks: ['validationInput'] }));
      process.exitCode = 1;
    }
  });
}
