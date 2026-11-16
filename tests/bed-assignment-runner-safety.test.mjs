import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  integrationMayStart,
  validateIdentityReceipt,
  validateRegressionSummary,
} = require('./helpers/bed-assignment-runner-safety.cjs');

function validReceipt() {
  const now = new Date().toISOString();
  const checks = [
    'PG_VERSION',
    'postmaster.pid identity and epoch start',
    'pg_ctl status',
    'pg_isready',
    'Get-Process executable and start time',
    'CIM path command line and start time',
    'Get-NetTCPConnection listener',
    'netstat listener agreement',
  ].map((name) => ({ name, passed: true }));
  return {
    generatedAtUtc: now,
    allPassed: true,
    identity: {
      clusterPath: 'C:\\pgsql\\hms-test-data',
      version: '17',
      pid: 2500,
      executable: 'C:\\pgsql\\bin\\postgres.exe',
      commandLineReferencesCluster: true,
      pidFileStartUtc: now,
      processStartUtc: now,
      port: 5433,
      listenAddress: '127.0.0.1',
    },
    checks,
  };
}

test('Bed Assignment runner accepts only a fresh complete PostgreSQL identity receipt', () => {
  assert.deepEqual(validateIdentityReceipt(validReceipt()), { valid: true, failedChecks: [] });
});

test('Bed Assignment identity receipt rejects wrong PGDATA, executable, PID start, and listener address', () => {
  const variants = [
    ['PGDATA', (receipt) => { receipt.identity.clusterPath = 'C:\\pgsql\\hms-replay-data'; }],
    ['PostgreSQLExecutable', (receipt) => { receipt.identity.executable = 'C:\\other\\postgres.exe'; }],
    ['PIDStartTime', (receipt) => { receipt.identity.processStartUtc = new Date(Date.now() - 60_000).toISOString(); }],
    ['LoopbackListener', (receipt) => { receipt.identity.listenAddress = '0.0.0.0'; }],
    ['LoopbackListener', (receipt) => { receipt.identity.port = 5434; }],
  ];
  for (const [expectedFailure, mutate] of variants) {
    const receipt = validReceipt();
    mutate(receipt);
    assert.ok(validateIdentityReceipt(receipt).failedChecks.includes(expectedFailure));
  }
});

test('Bed Assignment identity receipt rejects missing, stale, malformed, and failed identity checks', () => {
  assert.deepEqual(validateIdentityReceipt(null), { valid: false, failedChecks: ['receipt'] });
  const stale = validReceipt();
  stale.generatedAtUtc = new Date(Date.now() - 61_000).toISOString();
  assert.ok(validateIdentityReceipt(stale).failedChecks.includes('receiptFreshness'));
  const malformed = validReceipt();
  malformed.generatedAtUtc = 'not-a-timestamp';
  assert.ok(validateIdentityReceipt(malformed).failedChecks.includes('receiptFreshness'));
  const missingCheck = validReceipt();
  missingCheck.checks = missingCheck.checks.filter((check) => check.name !== 'netstat listener agreement');
  assert.ok(validateIdentityReceipt(missingCheck).failedChecks.includes('netstat listener agreement'));
  const failedCheck = validReceipt();
  failedCheck.checks.find((check) => check.name === 'Get-NetTCPConnection listener').passed = false;
  assert.ok(validateIdentityReceipt(failedCheck).failedChecks.includes('Get-NetTCPConnection listener'));
});

test('Bed Assignment TAP gate requires exact totals, zero failures, zero skips, and exit code zero', () => {
  const tap = 'TAP version 13\n1..2\nok 1 - first\nok 2 - second\n# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0';
  assert.equal(validateRegressionSummary({ output: tap, exitCode: 0, expectedCount: 2 }).valid, true);
  for (const [output, exitCode, expectedFailure] of [
    [tap.replace('# tests 2', '# tests 3'), 0, 'tests'],
    [tap.replace('# pass 2', '# pass 1'), 0, 'pass'],
    [tap.replace('# fail 0', '# fail 1'), 0, 'fail'],
    [tap.replace('# skipped 0', '# skipped 1'), 0, 'skipped'],
    [tap, 1, 'exitCode'],
  ]) {
    assert.ok(validateRegressionSummary({ output, exitCode, expectedCount: 2 }).failedChecks.includes(expectedFailure));
  }
});

test('Bed Assignment runner cannot authorize integration if any prerequisite fails', () => {
  const allValid = { receiptValid: true, parentReadinessPassed: true, regressionValid: true };
  assert.equal(integrationMayStart(allValid), true);
  for (const key of Object.keys(allValid)) {
    assert.equal(integrationMayStart({ ...allValid, [key]: false }), false, `${key} failure blocks integration startup`);
  }

  const runnerPath = path.join(os.tmpdir(), 'hms-bed-assignment-one-time.ps1');
  if (existsSync(runnerPath)) {
    const runnerSource = readFileSync(runnerPath, 'utf8');
    const readinessFunction = runnerSource.match(/function Parent-Readiness\([\s\S]*?(?=\r?\nfunction )/i)?.[0];
    assert.ok(readinessFunction, 'the local runner must retain its normal-user PostgreSQL readiness function');
    assert.match(readinessFunction, /\$postgresProcessId\b/i);
    assert.doesNotMatch(readinessFunction, /\$(?:[a-z]+:)?pid\b/i,
      'the readiness function must not declare, assign, or reference the reserved PowerShell PID variable');
  }
});

test('Bed Assignment runner CLI authorization fails closed when a prerequisite is false', () => {
  const helperPath = path.resolve('tests/helpers/bed-assignment-runner-safety.cjs');
  const run = (payload) => spawnSync(process.execPath, [helperPath, 'authorize'], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
  });
  const passing = run({ receiptValid: true, parentReadinessPassed: true, regressionValid: true });
  assert.equal(passing.status, 0);
  assert.deepEqual(JSON.parse(passing.stdout), {
    valid: true,
    failedChecks: [],
  });
  const blocked = run({ receiptValid: false, parentReadinessPassed: true, regressionValid: true });
  assert.equal(blocked.status, 1);
  assert.equal(JSON.parse(blocked.stdout).valid, false);
});
