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
