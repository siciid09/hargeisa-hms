export const MAIN_HMS_DB_CONFIRMATION = 'HMS_ALLOW_MAIN_DATABASE_VERIFICATION';
export const BASELINE_REPLAY_DB_CONFIRMATION = 'HMS_ALLOW_BASELINE_REPLAY_TESTS';

/**
 * Main-HMS database checks read the configured application database and may
 * perform rollback-only synthetic writes. Require both the per-suite switch
 * and a separate process-level confirmation before their callbacks can run.
 */
export function mainHmsDatabaseTestSkip(suiteVariable, environment = process.env) {
  if (environment[suiteVariable] !== '1') {
    return `Set ${suiteVariable}=1 to opt into this main-HMS database check.`;
  }
  if (environment[MAIN_HMS_DB_CONFIRMATION] !== '1') {
    return `Set ${MAIN_HMS_DB_CONFIRMATION}=1 in the test process to confirm main-HMS database access.`;
  }
  return false;
}

/** Fixed-target local integration tests mutate the existing replay baseline. */
export function baselineReplayDatabaseTestSkip(environment = process.env) {
  if (environment[BASELINE_REPLAY_DB_CONFIRMATION] !== '1') {
    return `Set ${BASELINE_REPLAY_DB_CONFIRMATION}=1 in the test process to confirm use of the existing hms_baseline_replay database.`;
  }
  return false;
}
