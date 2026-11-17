// Brute-force protection for the public auth endpoints, shared across server instances
// through hms.auth_rate_limits (migration 20261026). Keys are SHA-256 hashes, so no email,
// phone number or IP address is stored.
//   Login, per identifier: LOGIN_IDENTIFIER_LIMIT failures within WINDOW -> locked for LOCK.
//   Login, per client IP:  LOGIN_IP_LIMIT failures within WINDOW -> locked for LOCK.
//   Registration, per IP:  REGISTER_IP_LIMIT attempts per hour.
// A successful login clears that identifier's counter. If the limiter itself fails (e.g. the
// table is missing) it logs and lets the request through, because login cannot work without
// the database anyway.
import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';

import { query } from './database';
import { AppError } from './errors';

export const LOGIN_IDENTIFIER_LIMIT = 5;
export const LOGIN_IP_LIMIT = 30;
export const REGISTER_IP_LIMIT = 10;
export const WINDOW_MINUTES = 15;
export const LOCK_MINUTES = 15;
const REGISTER_WINDOW_MINUTES = 60;

export class TooManyAttemptsError extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'TooManyAttemptsError';
  constructor(retryAfterSeconds: number) {
    super('Too many attempts. Please wait a few minutes and try again.', 429, { retryAfterSeconds });
  }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const identifierBucket = (identifier: string) => `login:id:${hash(identifier.trim().toLowerCase())}`;
export const ipBucket = (scope: 'login' | 'register', ip: string) => `${scope}:ip:${hash(ip)}`;

/** First X-Forwarded-For hop (set by the hosting proxy), else X-Real-IP; null when unknown. */
export function clientIp(req: Pick<NextRequest, 'headers'>): string | null {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = forwarded || req.headers.get('x-real-ip')?.trim() || '';
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null;
}

function safe<T>(fallback: T, work: () => Promise<T>): Promise<T> {
  return work().catch((error) => {
    console.error('[rate-limit] limiter unavailable, allowing request:', (error as { code?: string })?.code ?? (error as Error)?.message);
    return fallback;
  });
}

/** Throws TooManyAttemptsError when any of the buckets is currently locked. */
export async function assertNotLocked(buckets: string[]) {
  const lock = await safe<number | null>(null, async () => {
    const r = await query<{ retry: string }>(
      `SELECT CEIL(EXTRACT(EPOCH FROM MAX(locked_until) - now()))::text AS retry FROM hms.auth_rate_limits WHERE bucket = ANY($1::text[]) AND locked_until > now()`, [buckets]);
    return r.rows[0]?.retry == null ? null : Number(r.rows[0].retry);
  });
  if (lock != null && lock > 0) throw new TooManyAttemptsError(lock);
}

/** Counts one event in the bucket; returns true when this event reaches the limit and locks it. */
export async function recordAttempt(bucket: string, limit: number, windowMinutes = WINDOW_MINUTES, lockMinutes = LOCK_MINUTES) {
  return safe(false, async () => {
    const r = await query<{ failures: number; locked: boolean }>(`
      INSERT INTO hms.auth_rate_limits AS l (bucket, failures, window_started_at, locked_until, updated_at)
      VALUES ($1, 1, now(), CASE WHEN 1 >= $2 THEN now() + make_interval(mins => $4) END, now())
      ON CONFLICT (bucket) DO UPDATE SET
        failures = CASE WHEN l.window_started_at < now() - make_interval(mins => $3) THEN 1 ELSE l.failures + 1 END,
        window_started_at = CASE WHEN l.window_started_at < now() - make_interval(mins => $3) THEN now() ELSE l.window_started_at END,
        locked_until = CASE WHEN (CASE WHEN l.window_started_at < now() - make_interval(mins => $3) THEN 1 ELSE l.failures + 1 END) >= $2
          THEN now() + make_interval(mins => $4) ELSE l.locked_until END,
        updated_at = now()
      RETURNING failures, (locked_until > now()) AS locked`, [bucket, limit, windowMinutes, lockMinutes]);
    if (Math.random() < 0.02) await query(`DELETE FROM hms.auth_rate_limits WHERE updated_at < now() - interval '1 day' AND (locked_until IS NULL OR locked_until < now())`);
    return r.rows[0]?.locked === true;
  });
}

export async function clearBucket(bucket: string) {
  await safe(undefined, async () => { await query('DELETE FROM hms.auth_rate_limits WHERE bucket = $1', [bucket]); });
}

/** Wraps a login attempt: refuses while locked, counts credential failures, clears on success. */
export async function guardLogin<T>(req: Pick<NextRequest, 'headers'>, identifier: string, attempt: () => Promise<T>): Promise<T> {
  const ip = clientIp(req);
  const idKey = identifierBucket(identifier);
  const ipKey = ip ? ipBucket('login', ip) : null;
  await assertNotLocked(ipKey ? [idKey, ipKey] : [idKey]);
  try {
    const result = await attempt();
    await clearBucket(idKey);
    return result;
  } catch (error) {
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 400 || status === 401) {
      await recordAttempt(idKey, LOGIN_IDENTIFIER_LIMIT);
      if (ipKey) await recordAttempt(ipKey, LOGIN_IP_LIMIT);
    }
    throw error;
  }
}

/** Registration: every attempt counts against the client IP. */
export async function guardRegister(req: Pick<NextRequest, 'headers'>) {
  const ip = clientIp(req);
  if (!ip) return;
  const key = ipBucket('register', ip);
  await assertNotLocked([key]);
  await recordAttempt(key, REGISTER_IP_LIMIT, REGISTER_WINDOW_MINUTES, REGISTER_WINDOW_MINUTES);
}
