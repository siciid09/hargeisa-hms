import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expectedProjectRef = 'urcwaqwiqsoiomqovxrf';
const expectedOrganizationId = '0e101720-386e-490a-9a64-d733420f9047';
const inspectedUserId = '05b4f369-efc7-4afb-a48f-d0526faa8dba';
const caRelativePath = '.local-certs/prod-ca-2021.crt';
const expectedCaFingerprint = '807025add50ed21d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa';

const permissionCodes = [
  'service_requests.read',
  'service_requests.create',
  'lab_orders.create',
  'lab_orders.submit',
  'patients.read',
  'lab_test_catalog.read',
  'specimens.create',
  'specimens.update',
  'specimens.process',
  'specimens.reject',
  'lab_results.read',
  'lab_results.create',
  'lab_results.update',
  'lab_results.verify',
  'medication_requests.read',
  'medication_requests.create',
  'medication_dispenses.create',
];

const fixedSelects = [
  {
    key: 'administratorRoleAssignments',
    text: `
      WITH target_user AS (
        SELECT u.id, u.status
        FROM hms.app_users u
        WHERE u.auth_user_id = $1::uuid
        UNION ALL
        SELECT u.id, u.status
        FROM hms.app_users u
        WHERE u.id = $1::uuid
          AND NOT EXISTS (
            SELECT 1 FROM hms.app_users auth_match
            WHERE auth_match.auth_user_id = $1::uuid
          )
      )
      SELECT
        r.code AS role_code,
        r.name AS role_name,
        r.organization_id AS role_organization_id,
        ur.facility_id,
        ur.department_id,
        ur.active AS assignment_active,
        ur.starts_at,
        ur.ends_at,
        r.active AS role_active,
        (u.status = 'active'
          AND ur.active
          AND r.active
          AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
          AND (ur.starts_at IS NULL OR ur.starts_at <= now())
          AND (ur.ends_at IS NULL OR ur.ends_at >= now())) AS currently_effective
      FROM target_user u
      JOIN hms.staff s ON s.user_id = u.id
      JOIN hms.user_roles ur ON ur.user_id = u.id
      JOIN hms.roles r ON r.id = ur.role_id
      WHERE s.organization_id = $2::uuid
      ORDER BY r.code, ur.facility_id NULLS FIRST, ur.department_id NULLS FIRST;
    `,
    values: [inspectedUserId, expectedOrganizationId],
  },
  {
    key: 'effectivePermissions',
    text: `
      WITH requested AS (
        SELECT code, ordinal
        FROM unnest($3::text[]) WITH ORDINALITY AS input(code, ordinal)
      ),
      target_user AS (
        SELECT u.id, u.status
        FROM hms.app_users u
        WHERE u.auth_user_id = $1::uuid
        UNION ALL
        SELECT u.id, u.status
        FROM hms.app_users u
        WHERE u.id = $1::uuid
          AND NOT EXISTS (
            SELECT 1 FROM hms.app_users auth_match
            WHERE auth_match.auth_user_id = $1::uuid
          )
      ),
      grants AS (
        SELECT
          p.code AS permission_code,
          r.code AS role_code,
          r.name AS role_name,
          ur.facility_id,
          ur.department_id
        FROM target_user u
        JOIN hms.staff s ON s.user_id = u.id
        JOIN hms.user_roles ur ON ur.user_id = u.id
        JOIN hms.roles r ON r.id = ur.role_id
        JOIN hms.role_permissions rp ON rp.role_id = r.id
        JOIN hms.permissions p ON p.id = rp.permission_id
        JOIN requested q ON q.code = p.code
        WHERE u.status = 'active'
          AND s.organization_id = $2::uuid
          AND ur.active = true
          AND ur.facility_id IS NULL
          AND ur.department_id IS NULL
          AND r.active = true
          AND (r.organization_id = $2::uuid OR r.organization_id IS NULL)
          AND (ur.starts_at IS NULL OR ur.starts_at <= now())
          AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      )
      SELECT
        q.code AS permission_code,
        (count(g.permission_code) > 0) AS granted,
        COALESCE(
          jsonb_agg(DISTINCT jsonb_build_object(
            'role_code', g.role_code,
            'role_name', g.role_name,
            'facility_id', g.facility_id,
            'department_id', g.department_id
          )) FILTER (WHERE g.permission_code IS NOT NULL),
          '[]'::jsonb
        ) AS grants
      FROM requested q
      LEFT JOIN grants g ON g.permission_code = q.code
      GROUP BY q.code, q.ordinal
      ORDER BY q.ordinal;
    `,
    values: [inspectedUserId, expectedOrganizationId, permissionCodes],
  },
  {
    key: 'laboratoryTestCatalog',
    text: `
      SELECT
        count(*)::integer AS total_records,
        count(*) FILTER (WHERE active = true)::integer AS active_records,
        count(*) FILTER (WHERE active = false)::integer AS inactive_records,
        COALESCE(
          jsonb_agg(jsonb_build_object('name', name, 'code', code) ORDER BY code)
            FILTER (WHERE active = true),
          '[]'::jsonb
        ) AS active_tests
      FROM hms.lab_test_catalog
      WHERE organization_id = $1::uuid;
    `,
    values: [expectedOrganizationId],
  },
  {
    key: 'laboratoryServiceRequests',
    text: `
      WITH organization_requests AS (
        SELECT sr.request_type, sr.status
        FROM hms.service_requests sr
        JOIN hms.facilities f ON f.id = sr.facility_id
        WHERE f.organization_id = $1::uuid
      ), all_status_counts AS (
        SELECT status, count(*)::integer AS record_count
        FROM organization_requests
        GROUP BY status
      ), laboratory_status_counts AS (
        SELECT status, count(*)::integer AS record_count
        FROM organization_requests
        WHERE request_type = 'laboratory'
        GROUP BY status
      )
      SELECT
        (SELECT count(*)::integer FROM organization_requests) AS total_service_requests,
        (SELECT count(*)::integer FROM organization_requests
          WHERE request_type = 'laboratory') AS laboratory_service_requests,
        COALESCE(
          (SELECT jsonb_agg(jsonb_build_object('status', status, 'count', record_count)
            ORDER BY status) FROM all_status_counts),
          '[]'::jsonb
        ) AS all_request_statuses,
        COALESCE(
          (SELECT jsonb_agg(jsonb_build_object('status', status, 'count', record_count)
            ORDER BY status) FROM laboratory_status_counts),
          '[]'::jsonb
        ) AS laboratory_request_statuses;
    `,
    values: [expectedOrganizationId],
  },
];

function emit(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function fail(message, phase = 'preflight') {
  emit({
    status: 'ABORTED',
    phase,
    blocker: message,
    projectIdentityVerified: false,
    databaseIdentityVerified: false,
    tlsVerified: false,
    readOnlyTransactionVerified: false,
    hmsSelectQueriesExecuted: 0,
    sqlStatementsExecuted: 0,
    databaseConnectionAttempted: false,
    productionWrites: 0,
    migrations: 0,
    schemaChanges: 0,
    permissionChanges: 0,
  });
  process.exitCode = 2;
}

function parseExpectedProjectArg(args) {
  const expectedArg = `--expected-project-ref=${expectedProjectRef}`;
  if (args.length !== 1 || args[0] !== expectedArg) {
    throw new Error(`Run with exactly ${expectedArg}`);
  }
}

function validateConfiguredIdentity(supabaseUrlValue, databaseUrlValue) {
  const supabaseUrl = new URL(supabaseUrlValue);
  const databaseUrl = new URL(databaseUrlValue);
  const expectedSupabaseHost = `${expectedProjectRef}.supabase.co`;
  const databaseHost = databaseUrl.hostname.toLowerCase();
  const username = decodeURIComponent(databaseUrl.username);

  if (supabaseUrl.protocol !== 'https:'
      || supabaseUrl.hostname.toLowerCase() !== expectedSupabaseHost
      || supabaseUrl.username
      || supabaseUrl.password) {
    throw new Error('Configured Supabase URL does not positively identify the expected project.');
  }
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
      || databaseUrl.pathname !== '/postgres'
      || !databaseUrl.password
      || databaseUrl.search.length > 0
      || databaseUrl.hash.length > 0) {
    throw new Error('Read-only database URL is incomplete or contains unsupported connection overrides.');
  }

  const directHostMatches = databaseHost === `db.${expectedProjectRef}.supabase.co`;
  const poolerHostMatches = /^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(databaseHost)
    && username.toLowerCase().endsWith(`.${expectedProjectRef}`);
  if (!directHostMatches && !poolerHostMatches) {
    throw new Error('Database endpoint does not positively identify the expected Supabase project.');
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Global Node TLS verification is disabled in this process.');
  }

  return { databaseUrl, projectRef: expectedProjectRef };
}

async function main() {
  let phase = 'preflight';
  let client;
  let transactionOpen = false;
  let sqlStatementsSent = 0;
  let hmsSelectQueriesExecuted = 0;
  let identitySelectExecuted = false;
  let projectIdentityVerified = false;
  let databaseIdentityVerified = false;
  let tlsVerified = false;
  let readOnlyTransactionVerified = false;
  let databaseConnectionAttempted = false;

  try {
    parseExpectedProjectArg(process.argv.slice(2));

    const supabaseUrlValue = process.env.HMS_PRODUCTION_SUPABASE_URL;
    const databaseUrlValue = process.env.HMS_PRODUCTION_READONLY_DATABASE_URL;
    if (!supabaseUrlValue || !databaseUrlValue) {
      const missing = [
        !supabaseUrlValue && 'HMS_PRODUCTION_SUPABASE_URL',
        !databaseUrlValue && 'HMS_PRODUCTION_READONLY_DATABASE_URL',
      ].filter(Boolean);
      fail(`Required secret/configuration environment variable(s) are absent: ${missing.join(', ')}.`);
      return;
    }

    const identity = validateConfiguredIdentity(supabaseUrlValue, databaseUrlValue);
    projectIdentityVerified = identity.projectRef === expectedProjectRef;

    phase = 'ca-preflight';
    const caPath = path.join(root, caRelativePath);
    const ca = await readFile(caPath, 'utf8');
    const certificate = new X509Certificate(ca);
    const actualFingerprint = certificate.fingerprint256.replaceAll(':', '').toLowerCase();
    if (actualFingerprint !== expectedCaFingerprint
        || Date.now() < Date.parse(certificate.validFrom)
        || Date.now() > Date.parse(certificate.validTo)) {
      throw new Error('Pinned production CA certificate is invalid, expired, or does not match the approved fingerprint.');
    }

    client = new Client({
      connectionString: identity.databaseUrl.href,
      ssl: {
        ca,
        rejectUnauthorized: true,
        servername: identity.databaseUrl.hostname,
        checkServerIdentity: (_hostname, peerCertificate) =>
          tls.checkServerIdentity(identity.databaseUrl.hostname, peerCertificate),
      },
      connectionTimeoutMillis: 12000,
      statement_timeout: 20000,
      query_timeout: 25000,
    });

    phase = 'connect-and-tls';
    databaseConnectionAttempted = true;
    await client.connect();
    const socket = client.connection?.stream;
    const peerCertificate = socket?.getPeerCertificate?.();
    tlsVerified = Boolean(
      socket?.encrypted
      && socket?.authorized === true
      && !socket?.authorizationError
      && peerCertificate?.subject
      && peerCertificate?.issuer,
    );
    if (!tlsVerified) throw new Error('PostgreSQL TLS encryption, CA authorization, or hostname verification failed.');

    phase = 'read-only-transaction';
    sqlStatementsSent += 1;
    await client.query('BEGIN TRANSACTION READ ONLY;');
    transactionOpen = true;
    sqlStatementsSent += 1;
    const readOnlyResult = await client.query('SHOW transaction_read_only;');
    if (readOnlyResult.rows[0]?.transaction_read_only !== 'on') {
      throw new Error('PostgreSQL did not confirm transaction_read_only=on.');
    }
    readOnlyTransactionVerified = true;

    phase = 'database-identity';
    sqlStatementsSent += 1;
    identitySelectExecuted = true;
    const identityResult = await client.query(`
      SELECT current_database() AS database_name, version() AS server_version;
    `);
    const databaseIdentity = identityResult.rows[0];
    if (databaseIdentity?.database_name !== 'postgres') {
      throw new Error('Connected database is not the intended HMS PostgreSQL database.');
    }
    databaseIdentityVerified = true;

    phase = 'fixed-hms-selects';
    const data = {};
    for (const statement of fixedSelects) {
      sqlStatementsSent += 1;
      hmsSelectQueriesExecuted += 1;
      const result = await client.query(statement.text, statement.values);
      data[statement.key] = result.rows;
    }

    phase = 'rollback';
    sqlStatementsSent += 1;
    await client.query('ROLLBACK');
    transactionOpen = false;

    emit({
      status: 'COMPLETE',
      targetProjectRef: expectedProjectRef,
      projectIdentityVerified,
      databaseIdentityVerified,
      databaseConnectionAttempted,
      database: databaseIdentity.database_name,
      postgresVersion: databaseIdentity.server_version,
      tls: {
        encrypted: true,
        caFingerprintPinned: true,
        caAuthorized: true,
        hostnameVerified: true,
        rejectUnauthorized: true,
      },
      tlsVerified,
      readOnlyTransaction: 'on',
      readOnlyTransactionVerified,
      hmsSelectQueriesExecuted,
      identitySelectExecuted,
      sqlStatementsExecuted: sqlStatementsSent,
      data,
      productionWrites: 0,
      migrations: 0,
      schemaChanges: 0,
      permissionChanges: 0,
      rollbackCompleted: true,
    });
  } catch (error) {
    const safeBlockers = {
      preflight: 'Expected project argument or required configuration is invalid.',
      'ca-preflight': 'Pinned production CA certificate is missing, invalid, expired, or mismatched.',
      'connect-and-tls': 'Database connection or strict TLS verification failed.',
      'read-only-transaction': 'Explicit READ ONLY transaction could not be confirmed.',
      'database-identity': 'Database identity is not the intended HMS PostgreSQL database.',
      'fixed-hms-selects': 'A fixed HMS SELECT failed; no writes were attempted.',
      rollback: 'Read-only rollback failed.',
    };
    emit({
      status: 'ABORTED',
      phase,
      blocker: safeBlockers[phase] ?? 'Inspection aborted safely.',
      projectIdentityVerified,
      databaseIdentityVerified,
      databaseConnectionAttempted,
      tlsVerified,
      readOnlyTransactionVerified,
      hmsSelectQueriesExecuted,
      identitySelectExecuted,
      sqlStatementsExecuted: sqlStatementsSent,
      productionWrites: 0,
      migrations: 0,
      schemaChanges: 0,
      permissionChanges: 0,
    });
    process.exitCode = 2;
  } finally {
    if (client && transactionOpen) {
      try {
        sqlStatementsSent += 1;
        await client.query('ROLLBACK;');
      } catch {
        // The sanitized result already records the original failure.
      }
    }
    if (client) {
      try {
        await client.end();
      } catch {
        // Do not emit driver errors, which may contain connection details.
      }
    }
  }
}

await main();
