import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { fingerprintDatabaseSchema } from '../scripts/hms-schema-fingerprint.mjs';
import {
  MigrationRunnerError,
  adoptBaseline,
  adoptMigration,
  applyMigrations,
  discoverMigrations,
  historicalManifestDigest,
  readLedgerState,
  resolveTarget,
  runCli,
  sha256,
  verifyDatabaseIdentity,
} from '../scripts/hms-migration-runner.mjs';

const { Client } = pg;
const databaseUrl = process.env.HMS_MIGRATION_TEST_DATABASE_URL;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function syntheticBaseline() {
  const value = {
    baseline: {
      version: '20260930',
      cutoffVersion: '20260930',
      historicalMigrationCount: 0,
      historicalManifestSha256: historicalManifestDigest([]),
      schemaCapture: {
        sha256: 'b'.repeat(64),
        fingerprintFormat: 'hms-schema-fingerprint/test',
        fingerprintSha256: 'c'.repeat(64),
      },
    },
    historicalMigrations: [],
    postBaselineAdoptionCandidates: [],
  };
  return { value, checksum: 'd'.repeat(64) };
}

async function relationExists(client, relation) {
  const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS exists', [relation]);
  return result.rows[0].exists;
}

async function ledgerRows(client) {
  if (!(await relationExists(client, 'hms.schema_migrations'))) return [];
  const result = await client.query('SELECT version, migration_name, checksum, record_type, status FROM hms.schema_migrations ORDER BY id');
  return result.rows;
}

test('HMS migration runner database integration — isolated loopback PostgreSQL only', { skip: !databaseUrl && 'HMS_MIGRATION_TEST_DATABASE_URL is not configured' }, async () => {
  const target = await resolveTarget({ mode: 'local-test' });
  const client = new Client(target.options);
  await client.connect();
  let tempDir;
  const extraClients = [];
  try {
    const identity = await verifyDatabaseIdentity(client, target);
    assert.equal(identity.database, target.database);
    assert.equal(identity.transactionReadOnly, 'on');
    assert.match(identity.serverVersion, /^17\./);

    const empty = await client.query(`
      SELECT count(*)::integer AS relations
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
    `);
    assert.equal(empty.rows[0].relations, 0, 'test database must be an empty disposable database before setup');

    const commandEnv = { ...process.env, HMS_MIGRATION_TEST_DATABASE_URL: databaseUrl };
    for (const command of ['status', 'dry-run']) {
      const result = spawnSync(process.execPath, ['scripts/hms-migration-runner.mjs', command, '--target=local-test'], {
        cwd: root,
        encoding: 'utf8',
        env: commandEnv,
        timeout: 30000,
      });
      assert.equal(result.status, 0, `${command} reports pending migrations on a database with no ledger`);
      assert.doesNotMatch(`${result.stdout}${result.stderr}`, /postgres(?:ql)?:\/\/[^\s"']+:[^\s"']+@/i);
      assert.match(result.stdout, /20261001_emergency_triage_workflow\.sql/);
      assert.match(result.stdout, /20261001_emergency_triage_admin_rbac\.sql/);
    }
    assert.equal((await client.query('SELECT to_regclass(\'hms.schema_migrations\') AS ledger')).rows[0].ledger, null, 'status and dry-run do not create the ledger');
    assert.equal((await client.query(`SELECT count(*)::integer AS relations FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'`)).rows[0].relations, 0, 'status and dry-run leave an empty database untouched');

    await client.query(`
      CREATE SCHEMA hms;
      CREATE SCHEMA auth;
      CREATE SCHEMA realtime;
      CREATE SCHEMA storage;
      CREATE TABLE auth.schema_migrations(marker integer NOT NULL);
      CREATE TABLE realtime.schema_migrations(marker integer NOT NULL);
      CREATE TABLE storage.migrations(marker integer NOT NULL);
      INSERT INTO auth.schema_migrations VALUES (11);
      INSERT INTO realtime.schema_migrations VALUES (22);
      INSERT INTO storage.migrations VALUES (33);
    `);
    const serviceBefore = await client.query(`
      SELECT (SELECT marker FROM auth.schema_migrations) AS auth_marker,
             (SELECT marker FROM realtime.schema_migrations) AS realtime_marker,
             (SELECT marker FROM storage.migrations) AS storage_marker
    `);

    const baselineInfo = syntheticBaseline();
    const syntheticFingerprint = await fingerprintDatabaseSchema(client);
    baselineInfo.value.baseline.schemaCapture.fingerprintSha256 = syntheticFingerprint;
    await adoptBaseline({ client, baselineInfo, target, confirmation: '20260930', schemaFingerprint: syntheticFingerprint, schemaPreflightVerified: true });
    const afterBaseline = await ledgerRows(client);
    assert.equal(afterBaseline.length, 1, 'baseline adoption creates one baseline row, not historical migration rows');
    assert.equal(afterBaseline[0].record_type, 'baseline');
    assert.equal(afterBaseline[0].version, 'baseline:20260930');
    assert.equal(afterBaseline[0].status, 'baseline');
    await assert.rejects(readLedgerState(client, baselineInfo, [], 'unexpected-project-ref'), /baseline details do not match/);

    tempDir = await mkdtemp(path.join(os.tmpdir(), 'hms-migration-runner-integration-'));
    const migrationDir = path.join(tempDir, 'migrations');
    await mkdir(migrationDir);
    const firstSql = `-- transaction wrappers are owned by the runner\nBEGIN;\nCREATE TABLE hms.runner_first(value text NOT NULL);\nINSERT INTO hms.runner_first VALUES ('committed');\nCOMMIT;`;
    const firstFile = path.join(migrationDir, '20500101_first.sql');
    await writeFile(firstFile, firstSql);
    let migrations = await discoverMigrations({ migrationDir, baseline: baselineInfo.value });
    assert.deepEqual(migrations.map((item) => item.state ?? 'pending'), ['pending']);

    assert.deepEqual(await applyMigrations({ client, baselineInfo, migrations }), ['20500101_first.sql']);
    const firstState = await readLedgerState(client, baselineInfo, migrations);
    assert.equal(firstState.migrationStates[0].state, 'applied');
    assert.equal((await ledgerRows(client)).length, 2);
    assert.deepEqual(await applyMigrations({ client, baselineInfo, migrations }), [], 'already-applied migration is not re-executed');

    const tampered = [{ ...migrations[0], checksum: 'e'.repeat(64) }];
    await assert.rejects(readLedgerState(client, baselineInfo, tampered), /checksum mismatch/);

    const failureSql = 'BEGIN; CREATE TABLE hms.runner_failure_should_rollback(id integer); INSERT INTO hms.no_such_relation VALUES (1); COMMIT;';
    const laterSql = 'BEGIN; CREATE TABLE hms.runner_later_should_not_run(id integer); COMMIT;';
    await writeFile(path.join(migrationDir, '20500102_failure.sql'), failureSql);
    await writeFile(path.join(migrationDir, '20500103_later.sql'), laterSql);
    migrations = await discoverMigrations({ migrationDir, baseline: baselineInfo.value });
    await assert.rejects(applyMigrations({ client, baselineInfo, migrations }), (error) => {
      assert.ok(error instanceof MigrationRunnerError);
      assert.match(error.message, /rolled back; later migrations were not run/);
      assert.equal(error.cause?.code, '42P01');
      return true;
    });
    assert.equal(await relationExists(client, 'hms.runner_failure_should_rollback'), false, 'failed DDL rolled back');
    assert.equal(await relationExists(client, 'hms.runner_later_should_not_run'), false, 'later migrations did not run');
    assert.equal((await ledgerRows(client)).length, 2, 'failed migration left no success record');

    await rm(path.join(migrationDir, '20500102_failure.sql'));
    await rm(path.join(migrationDir, '20500103_later.sql'));
    const concurrentSql = 'BEGIN; CREATE TABLE hms.runner_concurrent(id integer); COMMIT;';
    await writeFile(path.join(migrationDir, '20500104_concurrent.sql'), concurrentSql);
    const concurrentMigrations = await discoverMigrations({ migrationDir, baseline: baselineInfo.value });
    const clientA = new Client(target.options); const clientB = new Client(target.options);
    extraClients.push(clientA, clientB);
    await Promise.all([clientA.connect(), clientB.connect()]);
    const results = await Promise.all([
      applyMigrations({ client: clientA, baselineInfo, migrations: concurrentMigrations }),
      applyMigrations({ client: clientB, baselineInfo, migrations: concurrentMigrations }),
    ]);
    assert.equal(results.flat().filter((name) => name === '20500104_concurrent.sql').length, 1, 'advisory lock serializes runners and records once');
    assert.equal((await client.query("SELECT count(*)::integer AS count FROM hms.schema_migrations WHERE version='20500104_concurrent'")).rows[0].count, 1);

    const rbacName = '20261001_emergency_triage_admin_rbac.sql';
    const rbacBytes = await readFile(new URL(`../database/migrations/${rbacName}`, import.meta.url));
    await writeFile(path.join(migrationDir, rbacName), rbacBytes);
    const adoptionMigration = { version: rbacName.slice(0, -4), name: rbacName, checksum: sha256(rbacBytes), bytes: rbacBytes, sql: rbacBytes.toString('utf8') };
    const evidenceName = 'tests/reports/emergency-triage-admin-rbac-final-result.md';
    const evidenceBytes = await readFile(new URL(`../${evidenceName}`, import.meta.url));
    baselineInfo.value.postBaselineAdoptionCandidates = [{ version: adoptionMigration.version, filename: rbacName, sha256: adoptionMigration.checksum, evidenceReport: evidenceName, evidenceReportSha256: sha256(evidenceBytes) }];
    const allBeforeAdoption = await discoverMigrations({ migrationDir, baseline: baselineInfo.value });
    await assert.rejects(adoptMigration({ client, migration: adoptionMigration, migrations: allBeforeAdoption, baselineInfo, evidenceReference: 'missing', confirmation: adoptionMigration.version, postconditionVerified: true }), /exact reviewed evidence reference/);
    await assert.rejects(adoptMigration({ client, migration: adoptionMigration, migrations: allBeforeAdoption, baselineInfo, evidenceReference: evidenceName, confirmation: adoptionMigration.version }), /fresh read-only postcondition check/);
    await adoptMigration({ client, migration: adoptionMigration, migrations: allBeforeAdoption, baselineInfo, evidenceReference: evidenceName, confirmation: adoptionMigration.version, postconditionVerified: true });
    const adoptedState = await readLedgerState(client, baselineInfo, allBeforeAdoption);
    assert.equal(adoptedState.migrationStates.find((item) => item.version === adoptionMigration.version).state, 'adopted');
    assert.equal(await relationExists(client, 'hms.emergency_events'), false, 'adoption records evidence without executing Emergency/Triage SQL');

    await client.query(`
      CREATE FUNCTION hms.test_reject_migration_ledger_row() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.version = '20500105_ledger_failure' THEN RAISE EXCEPTION 'synthetic ledger insert failure'; END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER test_reject_migration_ledger_row
      BEFORE INSERT ON hms.schema_migrations
      FOR EACH ROW EXECUTE FUNCTION hms.test_reject_migration_ledger_row();
    `);
    const ledgerFailure = {
      version: '20500105_ledger_failure',
      name: '20500105_ledger_failure.sql',
      checksum: 'f'.repeat(64),
      sql: 'BEGIN; CREATE TABLE hms.runner_ledger_failure_should_rollback(id integer); COMMIT;',
    };
    await assert.rejects(applyMigrations({ client, baselineInfo, migrations: [...allBeforeAdoption, ledgerFailure] }), /rolled back; later migrations were not run/);
    assert.equal(await relationExists(client, 'hms.runner_ledger_failure_should_rollback'), false, 'migration DDL rolls back if ledger recording fails');
    assert.equal((await client.query("SELECT count(*)::integer AS count FROM hms.schema_migrations WHERE version='20500105_ledger_failure'")).rows[0].count, 0);
    await client.query('DROP TRIGGER test_reject_migration_ledger_row ON hms.schema_migrations; DROP FUNCTION hms.test_reject_migration_ledger_row();');

    const pendingSql = 'BEGIN; CREATE TABLE hms.runner_dry_run_must_not_exist(id integer); COMMIT;';
    const pendingName = '20500106_pending.sql';
    await writeFile(path.join(migrationDir, pendingName), pendingSql);
    const cliMigrations = await discoverMigrations({ migrationDir, baseline: baselineInfo.value });
    const beforeReadOnlyCommands = await ledgerRows(client);
    const savedLog = console.log;
    console.log = () => {};
    try {
      const dependencies = {
        resolveTarget: async () => target,
        readBaseline: async () => baselineInfo,
        discoverMigrations: async () => cliMigrations,
        discoverCleanInstallSeeds: async () => ({ seeds: [] }),
        client: new Client(target.options),
      };
      assert.equal(await runCli(['status', '--target=local-test'], dependencies), 0);
      assert.equal(await runCli(['dry-run', '--target=local-test'], { ...dependencies, client: new Client(target.options) }), 0);
    } finally { console.log = savedLog; }
    assert.deepEqual(await ledgerRows(client), beforeReadOnlyCommands, 'status and dry-run produce no ledger writes');
    assert.equal(await relationExists(client, 'hms.runner_dry_run_must_not_exist'), false);

    const serviceAfter = await client.query(`
      SELECT (SELECT marker FROM auth.schema_migrations) AS auth_marker,
             (SELECT marker FROM realtime.schema_migrations) AS realtime_marker,
             (SELECT marker FROM storage.migrations) AS storage_marker
    `);
    assert.deepEqual(serviceAfter.rows[0], serviceBefore.rows[0], 'Supabase-managed schema-migration tables remain untouched');
  } finally {
    await Promise.all(extraClients.map((extra) => extra.end().catch(() => {})));
    await client.end();
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
});
