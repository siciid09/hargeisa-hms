import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  mainHmsDatabaseTestSkip,
  MAIN_HMS_DB_CONFIRMATION,
  baselineReplayDatabaseTestSkip,
  BASELINE_REPLAY_DB_CONFIRMATION,
} from './helpers/main-hms-db-opt-in.mjs';

test('main-HMS database checks remain skipped without their suite-specific opt-in', () => {
  assert.match(
    mainHmsDatabaseTestSkip('BILLING_DB_VERIFY', {}),
    /BILLING_DB_VERIFY/,
  );
});

test('suite-specific opt-in alone cannot authorize main-HMS database access', () => {
  assert.match(
    mainHmsDatabaseTestSkip('BILLING_DB_VERIFY', { BILLING_DB_VERIFY: '1' }),
    new RegExp(MAIN_HMS_DB_CONFIRMATION),
  );
});

test('main-HMS database check runs only when both explicit opt-ins are present', () => {
  assert.equal(
    mainHmsDatabaseTestSkip('BILLING_DB_VERIFY', {
      BILLING_DB_VERIFY: '1',
      [MAIN_HMS_DB_CONFIRMATION]: '1',
    }),
    false,
  );
});

test('main-HMS database confirmation does not replace the suite-specific opt-in', () => {
  assert.match(
    mainHmsDatabaseTestSkip('BILLING_DB_VERIFY', {
      [MAIN_HMS_DB_CONFIRMATION]: '1',
    }),
    /BILLING_DB_VERIFY/,
  );
});

test('fixed baseline replay integration requires a separate explicit opt-in', () => {
  assert.match(
    baselineReplayDatabaseTestSkip({}),
    new RegExp(BASELINE_REPLAY_DB_CONFIRMATION),
  );
  assert.equal(
    baselineReplayDatabaseTestSkip({ [BASELINE_REPLAY_DB_CONFIRMATION]: '1' }),
    false,
  );
});

// The harness now provisions a disposable database instead of using the fixed hms_baseline_replay
// target; by default (no provisioning URL) it must still refuse before starting anything.
test('legacy Emergency/Triage HTTP harness refuses to start without an explicit disposable-database opt-in', () => {
  const environment = { ...process.env };
  delete environment[BASELINE_REPLAY_DB_CONFIRMATION];
  delete environment.HMS_MIGRATION_TEST_PROVISIONING_URL;
  const child = spawnSync(
    process.execPath,
    ['tests/emergency-triage-authenticated-local.integration.cjs'],
    { cwd: process.cwd(), env: environment, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(child.status, 2);
  assert.match(child.stderr, /HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created./);
});
