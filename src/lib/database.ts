import { Pool, types } from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';

// DATE columns (OID 1082) have no time zone. node-pg parses them as *local* midnight, so on a
// server east of UTC (Hargeisa is UTC+3) `toISOString().slice(0, 10)` returned the previous day
// (a date of birth of 1992-01-01 showed as 31 Dec 1991). Parse them as UTC midnight instead, so
// every mapper that formats a date with toISOString() gets the stored calendar date back.
export const parseDateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
types.setTypeParser(types.builtins.DATE, parseDateOnly);
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { connectWithRetry, resolveAppDatabaseUrl, resolveConnectTimeoutMs, resolvePoolMax } from './database-config';

const appDatabaseUrl = resolveAppDatabaseUrl(process.env);

const bundledCaPath = path.resolve(
  process.cwd(),
  '.local-certs/prod-ca-2021.crt'
);
const configuredCaPath = process.env.DATABASE_CA_FILE;
const caPath = configuredCaPath ?? (existsSync(bundledCaPath) ? bundledCaPath : undefined);
if (configuredCaPath && !existsSync(configuredCaPath)) {
  throw new Error('DATABASE_CA_FILE is configured but the CA file cannot be read.');
}
const databaseCa = caPath ? readFileSync(caPath, 'utf8') : undefined;

function isVerifiedLocalDisposableDatabase(connectionString: string | undefined): boolean {
  const verifiedTarget = process.env.HMS_DISPOSABLE_POSTGRES_TARGET;
  if (!connectionString || !verifiedTarget || process.env.NODE_ENV === 'production') return false;

  try {
    const url = new URL(connectionString);
    const database = decodeURIComponent(url.pathname.slice(1));
    const allowedQueryParameters = ['sslmode', 'application_name'];
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && url.hostname === '127.0.0.1'
      && url.port === '5433'
      && /^hms_migration_runner_test_[a-f0-9_]+$/.test(database)
      && database === verifiedTarget
      && (!url.searchParams.has('sslmode') || url.searchParams.get('sslmode') === 'disable')
      && [...url.searchParams.keys()].every((key) => allowedQueryParameters.includes(key));
  } catch {
    return false;
  }
}

// Prevent multiple instances of the pool in Next.js development mode
const globalForPg = global as unknown as { pgPool: Pool };

export const pool =
  globalForPg.pgPool ||
  withIdleErrorHandler(new Pool({
    connectionString: appDatabaseUrl,
    max: resolvePoolMax(process.env.DATABASE_POOL_MAX),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: resolveConnectTimeoutMs(process.env.DATABASE_CONNECT_TIMEOUT_MS),
    // Keep idle TCP connections alive through NAT so warm connections are reused
    // instead of paying the multi-round-trip handshake again.
    keepAlive: true,
    // Only a helper-verified, run-owned local disposable database may disable TLS.
    // Every other connection continues to require PostgreSQL TLS and verification.
    ssl: isVerifiedLocalDisposableDatabase(appDatabaseUrl)
      ? false
      : {
          rejectUnauthorized: true,
          ...(databaseCa ? { ca: databaseCa } : {}),
        },
  }));

/**
 * The Supabase pooler (or the network) can close idle connections. pg emits that as an
 * 'error' on the pool; without a listener Node treats it as an uncaught exception and the
 * server process can crash. Log it and let the pool discard the dead client instead.
 */
function withIdleErrorHandler(created: Pool): Pool {
  created.on('error', (error) => {
    console.error('[DB POOL] Idle database connection closed:', error.message);
  });
  return created;
}

if (process.env.NODE_ENV !== 'production') {
  globalForPg.pgPool = pool;
}

/**
 * A generic query helper to execute raw SQL against the database.
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
) {
  const client = await connectWithRetry(() => pool.connect());
  try {
    const result = await client.query<T>(text, params);
    return result;
  } finally {
    client.release();
  }
}

/**
 * A helper to execute database transactions.
 * STRICT TYPING: client is explicitly a PoolClient.
 */
export async function transaction<T>(
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await connectWithRetry(() => pool.connect());

  try {
    await client.query('BEGIN');

    const result = await callback(client);

    await client.query('COMMIT');
    return result;
  } catch (error: unknown) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
