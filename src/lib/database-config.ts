// Pool settings read from the environment. Kept separate from database.ts so they can be
// unit-tested without opening a pool.

export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const MIN_CONNECT_TIMEOUT_MS = 1_000;
const MAX_CONNECT_TIMEOUT_MS = 60_000;

/**
 * DATABASE_CONNECT_TIMEOUT_MS: how long to wait for a new PostgreSQL connection.
 * A connection to the Supabase session pooler needs several network round trips
 * (TCP, TLS, SCRAM, pooler handshake), which takes 1.5-3.5s from Hargeisa, so the
 * default is 10s. Invalid values fall back to the default; valid values are clamped
 * to 1s-60s.
 */
export function resolveConnectTimeoutMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_CONNECT_TIMEOUT_MS;
  if (!/^\d+$/.test(raw.trim())) return DEFAULT_CONNECT_TIMEOUT_MS;
  const value = Number(raw.trim());
  return Math.min(MAX_CONNECT_TIMEOUT_MS, Math.max(MIN_CONNECT_TIMEOUT_MS, value));
}

/**
 * Errors from opening a connection that are worth waiting out: the Supabase session pooler is
 * full (EMAXCONNSESSION - "max clients reached in session mode", 15 shared with the patient app
 * and scripts), or the connection attempt timed out / was cut while the network was slow.
 * Query errors (bad SQL, constraint violations) are never retried.
 */
export function isRetryableConnectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const code = (error as { code?: unknown } | null)?.code;
  return /EMAXCONNSESSION|max clients reached|timeout exceeded when trying to connect|Connection terminated due to connection timeout|Connection terminated unexpectedly/i.test(message)
    || code === 'ECONNRESET' || code === 'ETIMEDOUT';
}

export const CONNECT_RETRY_DELAYS_MS = [250, 750, 1500, 3000] as const;

/** Opens a connection, waiting and trying again (up to 4 more times, ~5.5 s) when the pooler is full or slow. */
export async function connectWithRetry<T>(connect: () => Promise<T>, delays: readonly number[] = CONNECT_RETRY_DELAYS_MS, sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await connect();
    } catch (error) {
      if (attempt >= delays.length || !isRetryableConnectError(error)) throw error;
      await sleep(delays[attempt]);
    }
  }
}

/**
 * Connection string for the running app. DATABASE_APP_URL (optional) lets the app use the Supabase
 * transaction pooler (port 6543), which shares a few database connections between many requests,
 * while DATABASE_URL stays on the session pooler for migrations and pg_dump backups, which need a
 * whole session. Without DATABASE_APP_URL nothing changes.
 */
export function resolveAppDatabaseUrl(env: Record<string, string | undefined>): string | undefined {
  const app = env.DATABASE_APP_URL?.trim();
  return app ? app : env.DATABASE_URL;
}

export const DEFAULT_POOL_MAX = 10;
/** DATABASE_POOL_MAX: most connections the app opens at once (default 10, clamped 1-50). */
export function resolvePoolMax(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return DEFAULT_POOL_MAX;
  return Math.min(50, Math.max(1, Number(raw.trim())));
}
