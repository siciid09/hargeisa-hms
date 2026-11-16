import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const DATABASE_PREFIX = 'hms_migration_runner_test_';
const RUN_COMMENT_PREFIX = 'hms-disposable-run:';
const PROVISIONING_HOST = '127.0.0.1';
const PROVISIONING_PORT = 5433;
const EXPECTED_DATA_DIRECTORY = 'C:\\pgsql\\hms-test-data';

export function isExpectedProvisioningDataDirectory(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const normalized = value.trim().replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
  const expected = EXPECTED_DATA_DIRECTORY.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
  return normalized === expected;
}

function isProvisioningEndpoint(address, port) {
  return String(address ?? '').split('/')[0] === PROVISIONING_HOST && port === PROVISIONING_PORT;
}

function quoteIdentifier(value) {
  if (!/^hms_migration_runner_test_[a-z0-9_]+$/.test(value)) throw new Error('Refusing an invalid disposable database identifier.');
  return `"${value}"`;
}

function redactError(error) {
  return String(error?.message ?? error).replace(/(postgres(?:ql)?:\/\/)[^\s]+/gi, '$1[redacted]');
}

function dataDirectoryPermissionError(error, connectionPhase) {
  if (error?.code !== '42501' || !/permission denied to examine\s+["']?data_directory["']?/i.test(String(error.message ?? ''))) {
    return error;
  }

  return Object.assign(new Error(
    `PostgreSQL denied data_directory inspection on the ${connectionPhase} connection (SQLSTATE 42501). Exact PGDATA verification remains required; the dedicated provisioning role needs pg_read_all_settings membership on the approved test cluster.`,
    { cause: error },
  ), { code: '42501' });
}

async function queryServerIdentity(client, connectionPhase) {
  try {
    return await client.query(`
      SELECT current_database() AS database_name,
             current_user AS database_user,
             current_setting('server_version') AS server_version,
             current_setting('data_directory') AS data_directory,
             current_setting('transaction_read_only') AS transaction_read_only,
             inet_server_addr()::text AS server_address,
             inet_server_port() AS server_port
    `);
  } catch (error) {
    throw dataDirectoryPermissionError(error, connectionPhase);
  }
}

export function parseLocalProvisioningUrl(raw) {
  if (typeof raw !== 'string' || !raw) throw new Error('HMS_MIGRATION_TEST_PROVISIONING_URL is required.');
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('The local provisioning URL is invalid.'); }
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
    || parsed.hostname !== PROVISIONING_HOST
    || parsed.port !== String(PROVISIONING_PORT)
    || !parsed.username
    || database !== 'postgres'
    || (parsed.searchParams.has('sslmode') && parsed.searchParams.get('sslmode') !== 'disable')
    || [...parsed.searchParams.keys()].some((key) => !['sslmode', 'application_name'].includes(key))) {
    throw new Error(`Provisioning requires PostgreSQL at ${PROVISIONING_HOST}:${PROVISIONING_PORT} with explicit port and database postgres; other hosts, ports, and targets are refused.`);
  }
  const username = decodeURIComponent(parsed.username);
  if (/\.[a-z0-9]{16,24}$/i.test(username)) throw new Error('Project-scoped Supabase database users are refused for local provisioning.');
  return { parsed, host: PROVISIONING_HOST, port: PROVISIONING_PORT, database, username };
}

async function verifyAdminIdentity(client, configured) {
  await client.query('BEGIN TRANSACTION READ ONLY');
  try {
    const result = await queryServerIdentity(client, 'provisioning');
    const row = result.rows[0];
    if (row.database_name !== 'postgres' || !isExpectedProvisioningDataDirectory(row.data_directory)
      || row.transaction_read_only !== 'on'
      || row.server_port !== configured.port || !isProvisioningEndpoint(row.server_address, row.server_port)
      || !/^17\./.test(row.server_version)) {
      throw new Error(`The provisioning connection did not verify as PostgreSQL 17 at ${PROVISIONING_HOST}:${PROVISIONING_PORT}, using the approved test data directory, on database postgres.`);
    }
    return row;
  } finally { await client.query('ROLLBACK'); }
}

async function verifyEmptyTarget(client, targetName, configured, expectedUser) {
  await client.query('BEGIN TRANSACTION READ ONLY');
  try {
    const identity = await queryServerIdentity(client, 'new disposable database');
    const row = identity.rows[0];
    if (row.database_name !== targetName || row.database_user !== expectedUser
      || !isExpectedProvisioningDataDirectory(row.data_directory)
      || row.server_port !== configured.port || !isProvisioningEndpoint(row.server_address, row.server_port)
      || row.transaction_read_only !== 'on' || !/^17\./.test(row.server_version)) {
      throw new Error(`The created disposable database identity did not match ${PROVISIONING_HOST}:${PROVISIONING_PORT} and the requested target.`);
    }
    const state = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM pg_namespace
         WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' AND nspname <> 'public') AS user_schemas,
        (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
           AND c.relkind IN ('r','p','v','m','f','S')) AS user_relations,
        (SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema') AS user_routines,
        (SELECT count(*)::integer FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
         WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
           AND t.typtype <> 'p' AND t.typcategory <> 'A') AS user_types
    `);
    const counts = state.rows[0];
    if (Object.values(counts).some((count) => Number(count) !== 0)) {
      throw new Error('The newly created disposable database is not empty; refusing schema installation.');
    }
    return row;
  } finally { await client.query('ROLLBACK'); }
}

async function dropExactCreatedDatabase(admin, configured, targetName, runId, cleanupReceipt) {
  await verifyAdminIdentity(admin, configured);
  const found = await admin.query(`
    SELECT d.datname, shobj_description(d.oid, 'pg_database') AS database_comment
    FROM pg_database d WHERE d.datname = $1
  `, [targetName]);
  if (found.rowCount !== 1) {
    cleanupReceipt.absenceConfirmed = true;
    return;
  }
  cleanupReceipt.ownershipCheckPerformed = true;
  const comment = found.rows[0].database_comment;
  if (comment !== `${RUN_COMMENT_PREFIX}${runId}`) {
    throw new Error(`Cleanup refused: disposable database ${targetName} no longer has this run's ownership marker.`);
  }
  cleanupReceipt.ownershipVerified = true;
  cleanupReceipt.dropAttempted = true;
  await admin.query(`DROP DATABASE ${quoteIdentifier(targetName)} WITH (FORCE)`);
  cleanupReceipt.dropConfirmed = true;
  const after = await admin.query('SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname=$1) AS exists', [targetName]);
  cleanupReceipt.absenceConfirmed = after.rows[0].exists === false;
  if (!cleanupReceipt.absenceConfirmed) throw new Error(`Cleanup did not remove exact disposable database ${targetName}.`);
}

export async function withDisposablePostgres({
  provisioningUrl = process.env.HMS_MIGRATION_TEST_PROVISIONING_URL,
  action,
  ClientType = Client,
  onCleanupReceipt = () => {},
} = {}) {
  if (typeof action !== 'function') throw new TypeError('A disposable database action callback is required.');
  const runId = randomUUID();
  let configured;
  let targetName;
  let admin;
  let created = false;
  const cleanupReceipt = {
    format: 'hms-disposable-cleanup-receipt/v1',
    runId,
    status: 'unverified',
    databaseCreated: false,
    cleanupAttempted: false,
    ownershipCheckPerformed: false,
    ownershipVerified: false,
    dropAttempted: false,
    dropConfirmed: false,
    absenceConfirmed: false,
  };
  let result;
  let actionError;
  let cleanupError;
  try {
    configured = parseLocalProvisioningUrl(provisioningUrl);
    targetName = `${DATABASE_PREFIX}${runId.replaceAll('-', '_')}`;
    const adminOptions = { connectionString: provisioningUrl, connectionTimeoutMillis: 4000, application_name: 'hms-disposable-test-provisioner' };
    admin = new ClientType(adminOptions);
    await admin.connect();
    const adminIdentity = await verifyAdminIdentity(admin, configured);
    const exists = await admin.query('SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname=$1) AS exists', [targetName]);
    if (exists.rows[0].exists) throw new Error('Generated disposable database name already exists; refusing to reuse it.');
    await admin.query(`CREATE DATABASE ${quoteIdentifier(targetName)}`);
    created = true;
    cleanupReceipt.databaseCreated = true;
    await admin.query(`COMMENT ON DATABASE ${quoteIdentifier(targetName)} IS '${RUN_COMMENT_PREFIX}${runId}'`);

    const targetUrl = new URL(provisioningUrl);
    targetUrl.pathname = `/${targetName}`;
    const targetConnectionString = targetUrl.toString();
    const targetOptions = { connectionString: targetConnectionString, connectionTimeoutMillis: 4000, application_name: 'hms-clean-install-replay' };
    const targetClient = new ClientType(targetOptions);
    await targetClient.connect();
    try {
      await verifyEmptyTarget(targetClient, targetName, configured, adminIdentity.database_user);
      const receipt = Object.freeze({
        format: 'hms-disposable-postgres-receipt/v1',
        runId,
        host: configured.host,
        port: configured.port,
        database: targetName,
        databaseComment: `${RUN_COMMENT_PREFIX}${runId}`,
      });
      const previousVerifiedTarget = process.env.HMS_DISPOSABLE_POSTGRES_TARGET;
      process.env.HMS_DISPOSABLE_POSTGRES_TARGET = targetName;
      try {
        result = await action({
          client: targetClient,
          targetUrl: targetConnectionString,
          targetOptions,
          target: { kind: 'local-test', host: configured.host, port: configured.port, database: targetName, options: targetOptions, expectedProjectRef: null },
          receipt,
          runId,
          adminIdentity: { database: adminIdentity.database_name, user: adminIdentity.database_user, port: adminIdentity.server_port, serverAddress: adminIdentity.server_address, serverVersion: adminIdentity.server_version },
        });
      } finally {
        if (previousVerifiedTarget === undefined) delete process.env.HMS_DISPOSABLE_POSTGRES_TARGET;
        else process.env.HMS_DISPOSABLE_POSTGRES_TARGET = previousVerifiedTarget;
      }
    } finally { await targetClient.end().catch(() => {}); }
  } catch (error) { actionError = error; }
  finally {
    if (created) {
      cleanupReceipt.cleanupAttempted = true;
      try {
        await dropExactCreatedDatabase(admin, configured, targetName, runId, cleanupReceipt);
        cleanupReceipt.status = cleanupReceipt.absenceConfirmed ? 'confirmed' : 'unverified';
      } catch (error) {
        cleanupError = error;
        cleanupReceipt.status = 'failed';
      }
    }
    if (admin) await admin.end().catch(() => {});
    try { onCleanupReceipt({ ...cleanupReceipt }); } catch { /* Diagnostic callbacks cannot alter cleanup or error propagation. */ }
  }
  if (cleanupError) {
    const message = `Disposable database cleanup failed; a temporary database may be orphaned: ${targetName}. Cleanup was limited to this exact target; do not broaden cleanup. ${redactError(cleanupError)}`;
    if (actionError) throw new AggregateError([actionError, cleanupError], `${message} Original run error: ${redactError(actionError)}`);
    throw new Error(message, { cause: cleanupError });
  }
  if (actionError) throw actionError;
  return { result, database: targetName, runId, host: configured.host, port: configured.port, cleaned: true };
}
