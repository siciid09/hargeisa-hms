import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isExpectedProvisioningDataDirectory, parseLocalProvisioningUrl, withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const localProvisioningUrl = 'postgresql://local_test:unused@127.0.0.1:5433/postgres?sslmode=disable';

test('provisioner accepts only PostgreSQL URLs at 127.0.0.1:5433 for the postgres maintenance database', () => {
  const parsed = parseLocalProvisioningUrl(localProvisioningUrl);
  assert.equal(parsed.host, '127.0.0.1');
  assert.equal(parsed.port, 5433);
  assert.equal(parsed.database, 'postgres');
  for (const url of [
    'postgresql://local_test:unused@db.example.invalid:5432/postgres',
    'postgresql://local_test:unused@localhost:5433/postgres',
    'postgresql://local_test:unused@[::1]:5433/postgres',
    'postgresql://local_test:unused@127.0.0.1/postgres',
    'postgresql://local_test:unused@127.0.0.1:5432/postgres',
    'postgresql://local_test:unused@127.0.0.1:5434/postgres',
    'postgresql://local_test:unused@127.0.0.1:5433/hms',
    'postgresql://local_test:unused@127.0.0.1:5433/postgres?sslmode=require',
    'postgresql://postgres.abcdefghijklmnop:unused@127.0.0.1:5432/postgres',
    'postgresql://local_test:unused@projectabcdefghijklmnop.supabase.co:5432/postgres',
  ]) assert.throws(() => parseLocalProvisioningUrl(url), /provisioning|local provisioning|invalid/i);
});

function mockDriver({
  preexisting = false,
  nonempty = false,
  failDrop = false,
  failComment = false,
  adminServerAddress = '127.0.0.1/32',
  adminServerPort = 5433,
  adminDataDirectory = 'C:\\pgsql\\hms-test-data',
  denyAdminDataDirectory = false,
  targetServerAddress = '127.0.0.1/32',
  targetServerPort = 5433,
  targetDataDirectory = 'C:\\pgsql\\hms-test-data',
  denyTargetDataDirectory = false,
} = {}) {
  const state = { exists: false, comment: null, databaseName: null, dropStatements: [], clients: 0 };
  class MockClient {
    constructor(options) {
      this.options = options;
      this.parsed = new URL(options.connectionString);
      this.isAdmin = this.parsed.pathname === '/postgres';
      this.database = decodeURIComponent(this.parsed.pathname.slice(1));
      state.clients += 1;
    }
    async connect() {}
    async end() {}
    async query(sql) {
      const normalized = sql.trim().replace(/\s+/g, ' ').toUpperCase();
      if (normalized.startsWith('BEGIN') || normalized === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (normalized.includes('SELECT CURRENT_DATABASE()')) {
        if ((this.isAdmin && denyAdminDataDirectory) || (!this.isAdmin && denyTargetDataDirectory)) {
          throw Object.assign(new Error('permission denied to examine "data_directory"'), { code: '42501' });
        }
        return { rows: [{
          database_name: this.database,
          database_user: 'local_test',
          server_version: '17.11',
          data_directory: this.isAdmin ? adminDataDirectory : targetDataDirectory,
          transaction_read_only: 'on',
          server_address: this.isAdmin ? adminServerAddress : targetServerAddress,
          server_port: this.isAdmin ? adminServerPort : targetServerPort,
        }], rowCount: 1 };
      }
      if (normalized.startsWith('SELECT EXISTS (SELECT 1 FROM PG_DATABASE')) {
        return { rows: [{ exists: this.isAdmin ? preexisting : false }], rowCount: 1 };
      }
      if (normalized.startsWith('CREATE DATABASE ')) {
        state.exists = true;
        state.databaseName = sql.match(/^CREATE DATABASE "([^"]+)"/i)?.[1] ?? null;
        return { rows: [], rowCount: 0 };
      }
      if (normalized.startsWith('COMMENT ON DATABASE ')) {
        if (failComment) throw new Error('mock ownership marker failure');
        const match = sql.match(/IS '([^']+)'/);
        state.comment = match?.[1] ?? null;
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes('AS USER_SCHEMAS')) {
        return { rows: [{ user_schemas: 0, user_relations: nonempty ? 1 : 0, user_routines: 0, user_types: 0 }], rowCount: 1 };
      }
      if (normalized.includes("OBJ_DESCRIPTION(D.OID, 'PG_DATABASE')")) {
        return { rows: [{ datname: this.database, database_comment: state.comment }], rowCount: 1 };
      }
      if (normalized.startsWith('DROP DATABASE ')) {
        state.dropStatements.push(sql);
        if (failDrop) throw new Error('mock cleanup failure');
        state.exists = false;
        return { rows: [], rowCount: 0 };
      }
      if (normalized.startsWith('SELECT EXISTS (SELECT 1 FROM PG_DATABASE WHERE DATNAME=$1)')) {
        return { rows: [{ exists: state.exists }], rowCount: 1 };
      }
      throw new Error(`Unexpected mocked provisioning SQL: ${sql}`);
    }
  }
  return { state, MockClient };
}

test('provisioner refuses a pre-existing generated target without dropping it', async () => {
  const { state, MockClient } = mockDriver({ preexisting: true });
  let cleanupReceipt;
  await assert.rejects(withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: MockClient,
    onCleanupReceipt: (value) => { cleanupReceipt = value; },
    action: async () => assert.fail('action must not run'),
  }), /already exists/);
  assert.equal(state.dropStatements.length, 0);
  assert.equal(cleanupReceipt.status, 'unverified');
  assert.equal(cleanupReceipt.databaseCreated, false);
  assert.match(cleanupReceipt.runId, /^[0-9a-f-]{36}$/i);
  assert.equal(Object.hasOwn(cleanupReceipt, 'database'), false);
});

test('provisioner checks the actual target server address and port before invoking replay', async () => {
  for (const options of [
    { adminServerAddress: '::1/128' },
    { adminServerPort: 5432 },
    { targetServerAddress: '::1/128' },
    { targetServerPort: 5432 },
  ]) {
    const { state, MockClient } = mockDriver(options);
    await assert.rejects(withDisposablePostgres({
      provisioningUrl: localProvisioningUrl,
      ClientType: MockClient,
      action: async () => assert.fail('replay must not run on an unexpected server endpoint'),
    }), /provisioning connection did not verify|identity did not match/);
    if (state.databaseName) {
      assert.equal(state.exists, false, 'verified current-run database is cleaned after target identity failure');
      assert.equal(state.dropStatements.length, 1);
    } else {
      assert.equal(state.exists, false, 'admin identity failure happens before database creation');
      assert.equal(state.dropStatements.length, 0);
    }
  }
});

test('provisioner requires the exact approved PGDATA before creating a disposable database', async () => {
  assert.equal(isExpectedProvisioningDataDirectory('C:\\pgsql\\hms-test-data'), true);
  assert.equal(isExpectedProvisioningDataDirectory('c:/pgsql/hms-test-data/'), true);
  assert.equal(isExpectedProvisioningDataDirectory('C:\\pgsql\\hms-replay-data'), false);
  for (const options of [
    { adminDataDirectory: 'C:\\pgsql\\hms-replay-data' },
    { adminDataDirectory: null },
  ]) {
    const { state, MockClient } = mockDriver(options);
    await assert.rejects(withDisposablePostgres({
      provisioningUrl: localProvisioningUrl,
      ClientType: MockClient,
      action: async () => assert.fail('wrong PGDATA must stop before replay'),
    }), /approved test data directory/);
    assert.equal(state.databaseName, null, 'PGDATA mismatch is rejected before CREATE DATABASE');
    assert.equal(state.dropStatements.length, 0);
  }
});

test('provisioner rechecks PGDATA on the created database connection before invoking replay', async () => {
  const { state, MockClient } = mockDriver({ targetDataDirectory: 'C:\\pgsql\\hms-replay-data' });
  let actionCalled = false;
  await assert.rejects(withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: MockClient,
    action: async () => { actionCalled = true; },
  }), /identity did not match/);
  assert.equal(actionCalled, false);
  assert.equal(state.exists, false, 'the exact run-owned target is cleaned after its identity check fails');
  assert.equal(state.dropStatements.length, 1);
});

test('provisioner diagnoses data_directory permission failures and preserves both PGDATA gates', async () => {
  const adminDenied = mockDriver({ denyAdminDataDirectory: true });
  await assert.rejects(withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: adminDenied.MockClient,
    action: async () => assert.fail('replay must not run when provisioning PGDATA cannot be verified'),
  }), (error) => {
    assert.equal(error.code, '42501');
    assert.equal(error.cause?.code, '42501', 'original PostgreSQL SQLSTATE remains available as the cause');
    assert.match(error.message, /data_directory inspection on the provisioning connection/);
    assert.match(error.message, /pg_read_all_settings/);
    assert.match(error.message, /Exact PGDATA verification remains required/);
    return true;
  });
  assert.equal(adminDenied.state.databaseName, null, 'provisioning identity failure occurs before database creation');
  assert.equal(adminDenied.state.dropStatements.length, 0);

  const targetDenied = mockDriver({ denyTargetDataDirectory: true });
  await assert.rejects(withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: targetDenied.MockClient,
    action: async () => assert.fail('replay must not run when target PGDATA cannot be verified'),
  }), (error) => {
    assert.equal(error.code, '42501');
    assert.equal(error.cause?.code, '42501', 'original PostgreSQL SQLSTATE remains available as the cause');
    assert.match(error.message, /data_directory inspection on the new disposable database connection/);
    assert.match(error.message, /pg_read_all_settings/);
    return true;
  });
  assert.equal(targetDenied.state.exists, false, 'verified run-owned database is cleaned after target identity permission failure');
  assert.equal(targetDenied.state.dropStatements.length, 1, 'cleanup remains limited to the exact run-owned target');
});

test('provisioner checks emptiness and cleans only its exact run-owned database after action failure', async () => {
  const { state, MockClient } = mockDriver();
  let targetName;
  let actionRunId;
  let cleanupReceipt;
  await assert.rejects(withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: MockClient,
    onCleanupReceipt: (value) => { cleanupReceipt = value; },
    action: async ({ target, receipt }) => {
      targetName = target.database;
      actionRunId = receipt.runId;
      assert.match(targetName, /^hms_migration_runner_test_/);
      assert.equal(receipt.database, targetName);
      throw new Error('synthetic action failure');
    },
  }), /synthetic action failure/);
  assert.equal(state.exists, false);
  assert.equal(state.dropStatements.length, 1);
  assert.equal(state.dropStatements[0], `DROP DATABASE "${targetName}" WITH (FORCE)`);
  assert.deepEqual(cleanupReceipt, {
    format: 'hms-disposable-cleanup-receipt/v1',
    runId: actionRunId,
    status: 'confirmed',
    databaseCreated: true,
    cleanupAttempted: true,
    ownershipCheckPerformed: true,
    ownershipVerified: true,
    dropAttempted: true,
    dropConfirmed: true,
    absenceConfirmed: true,
  });
});

test('provisioner rejects non-empty targets and refuses to broaden cleanup when ownership verification fails', async () => {
  const nonempty = mockDriver({ nonempty: true });
  await assert.rejects(withDisposablePostgres({ provisioningUrl: localProvisioningUrl, ClientType: nonempty.MockClient, action: async () => assert.fail('non-empty action must not run') }), /not empty/);
  assert.equal(nonempty.state.exists, false, 'verified run-owned target is cleaned after empty-check failure');
  assert.equal(nonempty.state.dropStatements.length, 1);

  const cleanupFailure = mockDriver({ failDrop: true });
  let targetName;
  let cleanupError;
  let failedCleanupReceipt;
  try { await withDisposablePostgres({
    provisioningUrl: localProvisioningUrl,
    ClientType: cleanupFailure.MockClient,
    onCleanupReceipt: (value) => { failedCleanupReceipt = value; },
    action: async ({ target }) => { targetName = target.database; },
  }); } catch (error) { cleanupError = error; }
  assert.ok(cleanupError);
  assert.match(cleanupError.message, new RegExp(`cleanup failed; a temporary database may be orphaned: ${targetName}`));
  assert.equal(cleanupFailure.state.dropStatements.length, 1);
  assert.match(cleanupFailure.state.dropStatements[0], /^DROP DATABASE "hms_migration_runner_test_[a-f0-9_]+" WITH \(FORCE\)$/);
  assert.equal(failedCleanupReceipt.status, 'failed');
  assert.equal(failedCleanupReceipt.ownershipVerified, true);
  assert.equal(failedCleanupReceipt.dropAttempted, true);
  assert.equal(failedCleanupReceipt.dropConfirmed, false);
  assert.equal(failedCleanupReceipt.absenceConfirmed, false);
});

test('marker-write failure refuses an unmarked drop and reports the orphaned exact database name', async () => {
  const { state, MockClient } = mockDriver({ failComment: true });
  let actionCalled = false;
  let error;
  let cleanupReceipt;
  try {
    await withDisposablePostgres({
      provisioningUrl: localProvisioningUrl,
      ClientType: MockClient,
      onCleanupReceipt: (value) => { cleanupReceipt = value; },
      action: async () => { actionCalled = true; },
    });
  } catch (caught) { error = caught; }

  assert.ok(error instanceof AggregateError);
  assert.equal(actionCalled, false);
  assert.match(error.message, new RegExp(`temporary database may be orphaned: ${state.databaseName}`));
  assert.match(error.message, /mock ownership marker failure/);
  assert.equal(state.exists, true, 'helper fails closed when the ownership marker cannot be verified');
  assert.equal(state.dropStatements.length, 0, 'unmarked database is never blindly dropped');
  assert.equal(cleanupReceipt.status, 'failed');
  assert.equal(cleanupReceipt.ownershipCheckPerformed, true);
  assert.equal(cleanupReceipt.ownershipVerified, false);
  assert.equal(cleanupReceipt.dropAttempted, false);
});

test('cleanup refuses to drop a run database whose ownership marker changed', async () => {
  const { state, MockClient } = mockDriver();
  let actionCalled = false;
  let error;
  try {
    await withDisposablePostgres({
      provisioningUrl: localProvisioningUrl,
      ClientType: MockClient,
      action: async () => {
        actionCalled = true;
        state.comment = 'hms-disposable-run:other-run';
      },
    });
  } catch (caught) { error = caught; }
  assert.ok(error instanceof Error);
  assert.equal(actionCalled, true);
  assert.match(error.message, /ownership marker/);
  assert.equal(state.exists, true);
  assert.equal(state.dropStatements.length, 0, 'cleanup never broadens beyond an exact verified ownership marker');
});
