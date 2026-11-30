// Authenticator (TOTP) sign-in (owner decision 2026-11-29, migration 20261205).
// Supabase Auth holds the authenticator and checks the 6-digit codes; hms.user_mfa records who has
// one switched on, and hms.user_mfa_backup_codes the one-time backup codes (scrypt hashes only).
//
//   status        what this sign-in still needs: confirm a code, set one up (administrators), nothing
//   startSetup    new authenticator: QR code + key to type in (replaces an unfinished set-up)
//   confirm       check a 6-digit code; first time also switches the authenticator on and returns
//                 10 one-time backup codes (shown once). Returns the stronger session (aal2).
//   redeemBackupCode password + backup code when the phone is lost: removes the old authenticator and
//                 the user sets up a new one (which issues new backup codes)
//   turnOff       non-administrators may switch it off again (needs a confirmed sign-in)
//   adminReset    an administrator removes someone's authenticator (lost phone), with a reason
// Every change is written to the audit log. Code and backup-code attempts are rate limited.
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

import { query, transaction } from '@/lib/database';
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { assertNotLocked, clearBucket, recordAttempt } from '@/lib/login-rate-limit';
import { ADMIN_ROLE_SQL, MFA_ENROLLED_SQL, mfaStep, type MfaStep } from '@/lib/mfa-policy';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

const CODE_ATTEMPTS = 5;
const BACKUP_CODE_COUNT = 10;
const BACKUP_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const ISSUER = 'Hargeisa HMS';

export type SignInSession = { accessToken: string; refreshToken: string; expiresIn: number | null; expiresAt: number | null };
type Factor = { id: string; factor_type: string; status: string; friendly_name?: string };

class MfaServiceError extends AppError {
  override name = 'MfaError';
  constructor(message: string, statusCode = 400) { super(message, statusCode); }
}

function supabase() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !anonKey || !serviceKey) throw new Error('Sign-in service is not configured (SUPABASE_URL / keys).');
  return { url, anonKey, serviceKey };
}

/** Call Supabase Auth as the signed-in user. */
async function asUser<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const { url, anonKey } = supabase();
  const response = await fetch(`${url}/auth/v1${path}`, {
    method, cache: 'no-store',
    headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = String(data.error_code ?? data.code ?? '');
    if (/invalid|mfa_verification_failed|expired/i.test(code) && path.endsWith('/verify')) throw new MfaServiceError('That code is not right. Check the time on your phone and try the newest code.');
    if (response.status === 429) throw new MfaServiceError('Too many attempts. Please wait a few minutes and try again.', 429);
    throw new MfaServiceError(String(data.msg ?? data.message ?? 'The sign-in service refused the request.'), response.status >= 500 ? 502 : 400);
  }
  return data as T;
}

/** Call Supabase Auth with the service key (removing someone's authenticator). */
async function asService(method: string, path: string) {
  const { url, serviceKey } = supabase();
  const response = await fetch(`${url}/auth/v1${path}`, {
    method, cache: 'no-store', headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!response.ok && response.status !== 404) throw new Error(`Sign-in service request failed (${response.status}).`);
  return response.status === 204 || response.status === 404 ? null : response.json().catch(() => null);
}

async function factorsOf(token: string): Promise<Factor[]> {
  const user = await asUser<{ factors?: Factor[] | null }>(token, 'GET', '/user');
  return (user.factors ?? []).filter((f) => f.factor_type === 'totp');
}

async function policy(authUserId: string) {
  const r = await query<{ enrolled: boolean; admin: boolean; backup_left: number; organization_id: string | null }>(`
    SELECT ${MFA_ENROLLED_SQL('$1::uuid')} AS enrolled, ${ADMIN_ROLE_SQL('$1::uuid')} AS admin,
      (SELECT count(*)::int FROM hms.user_mfa_backup_codes b WHERE b.auth_user_id = $1 AND b.used_at IS NULL) AS backup_left,
      (SELECT s.organization_id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id WHERE u.auth_user_id = $1 ORDER BY s.updated_at DESC LIMIT 1) AS organization_id
  `, [authUserId]);
  return r.rows[0] ?? { enrolled: false, admin: false, backup_left: 0, organization_id: null };
}

async function audit(organizationId: string | null, actorAuthUserId: string, action: string, entityAuthUserId: string, values?: Record<string, unknown>, reason?: string) {
  if (!organizationId) return;
  const target = await query<{ id: string }>('SELECT id FROM hms.app_users WHERE auth_user_id = $1', [entityAuthUserId]);
  const entityId = target.rows[0]?.id;
  if (!entityId) return;
  await transaction((client) => writeAuditEvent(client, {
    organizationId, authUserId: actorAuthUserId, action, entityType: 'app_users', entityId, newValues: values, reason,
  }));
}

// The key must fit the rule in hms.auth_rate_limits (login:id:<sha256>). The earlier 'mfa:user:…' key was
// refused by the database, so wrong codes were never counted (found 2026-11-30).
export const attemptBucket = (authUserId: string) => `login:id:${createHash('sha256').update(`mfa:${authUserId}`).digest('hex')}`;

async function guarded<T>(authUserId: string, work: () => Promise<T>): Promise<T> {
  const bucket = attemptBucket(authUserId);
  await assertNotLocked([bucket]);
  try {
    const result = await work();
    await clearBucket(bucket);
    return result;
  } catch (error) {
    if (error instanceof MfaServiceError && error.statusCode === 400) await recordAttempt(bucket, CODE_ATTEMPTS);
    throw error;
  }
}

export async function status(signIn: { token: string; userId: string; aal: string | null }) {
  const p = await policy(signIn.userId);
  let enrolled = p.enrolled;
  // The authenticator was removed outside the app (e.g. in Supabase): set it up again.
  if (enrolled) {
    const verified = (await factorsOf(signIn.token)).some((f) => f.status === 'verified');
    if (!verified) {
      await query('DELETE FROM hms.user_mfa WHERE auth_user_id = $1', [signIn.userId]);
      enrolled = false;
    }
  }
  const step: MfaStep = mfaStep({ enrolled, admin: p.admin }, signIn.aal);
  return { enrolled, required: p.admin, step, confirmed: signIn.aal === 'aal2', backupCodesLeft: enrolled ? p.backup_left : 0 };
}

export async function startSetup(signIn: { token: string; userId: string; aal: string | null }) {
  const factors = await factorsOf(signIn.token);
  if (factors.some((f) => f.status === 'verified')) {
    throw new ConflictError('An authenticator is already set up. Enter its code, or use a backup code if the phone is lost.');
  }
  for (const f of factors) await asUser(signIn.token, 'DELETE', `/factors/${f.id}`).catch(() => undefined);
  const created = await asUser<{ id: string; totp: { qr_code: string; secret: string; uri: string } }>(signIn.token, 'POST', '/factors', {
    factor_type: 'totp', issuer: ISSUER, friendly_name: `Authenticator ${new Date().toISOString().slice(0, 16)}`,
  });
  return { factorId: created.id, qrCode: qrImage(created.totp.qr_code), secret: created.totp.secret, uri: created.totp.uri };
}

/** The sign-in service returns the QR code as SVG text, which a browser cannot show as an image address
 *  (hand test 2026-11-30: no QR code was shown to anybody). Make it a proper image address. */
export function qrImage(raw: string) {
  if (/^data:[^,]*;base64,/.test(raw)) return raw;
  const svg = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
  return `data:image/svg+xml;base64,${Buffer.from(/^\s*%3C/i.test(svg) ? decodeURIComponent(svg) : svg, 'utf8').toString('base64')}`;
}

function newBackupCode() {
  const raw = Array.from({ length: 10 }, () => BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)]).join('');
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}
const normalizeBackupCode = (code: string) => code.toLowerCase().replace(/[^0-9a-z]/g, '');
function hashBackupCode(code: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(normalizeBackupCode(code), salt, 32).toString('base64')}`;
}
function backupCodeMatches(code: string, stored: string) {
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(normalizeBackupCode(code), Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

export async function confirm(signIn: { token: string; userId: string; aal: string | null }, body: unknown) {
  const { factorId, code } = (body ?? {}) as { factorId?: unknown; code?: unknown };
  const digits = typeof code === 'string' ? code.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(digits)) throw new ValidationError('Enter the 6-digit code from your authenticator app.');
  return guarded(signIn.userId, async () => {
    const factors = await factorsOf(signIn.token);
    const factor = typeof factorId === 'string' && factorId
      ? factors.find((f) => f.id === factorId)
      : factors.find((f) => f.status === 'verified');
    if (!factor) throw new NotFoundError('No authenticator is waiting for a code. Start the set-up again.');
    const challenge = await asUser<{ id: string }>(signIn.token, 'POST', `/factors/${factor.id}/challenge`, {});
    const session = await asUser<{ access_token: string; refresh_token: string; expires_in?: number; expires_at?: number }>(
      signIn.token, 'POST', `/factors/${factor.id}/verify`, { challenge_id: challenge.id, code: digits });
    const result: { session: SignInSession; backupCodes?: string[] } = {
      session: { accessToken: session.access_token, refreshToken: session.refresh_token, expiresIn: session.expires_in ?? null, expiresAt: session.expires_at ?? null },
    };
    const p = await policy(signIn.userId);
    if (!p.enrolled) {
      // First confirmed code: the authenticator is now on. Issue fresh one-time backup codes.
      const codes = Array.from({ length: BACKUP_CODE_COUNT }, newBackupCode);
      await transaction(async (client) => {
        await client.query(`INSERT INTO hms.user_mfa (auth_user_id, factor_id) VALUES ($1, $2)
          ON CONFLICT (auth_user_id) DO UPDATE SET factor_id = EXCLUDED.factor_id, enrolled_at = now(), updated_at = now()`, [signIn.userId, factor.id]);
        await client.query('DELETE FROM hms.user_mfa_backup_codes WHERE auth_user_id = $1', [signIn.userId]);
        for (const c of codes) await client.query('INSERT INTO hms.user_mfa_backup_codes (auth_user_id, code_hash) VALUES ($1, $2)', [signIn.userId, hashBackupCode(c)]);
      });
      await audit(p.organization_id, signIn.userId, 'user.mfa_enabled', signIn.userId, { backupCodes: BACKUP_CODE_COUNT });
      result.backupCodes = codes;
    }
    return result;
  });
}

export async function redeemBackupCode(signIn: { token: string; userId: string; aal: string | null }, body: unknown) {
  const code = typeof (body as { code?: unknown })?.code === 'string' ? (body as { code: string }).code : '';
  if (normalizeBackupCode(code).length !== 10) throw new ValidationError('Enter a backup code like abcde-12345.');
  return guarded(signIn.userId, async () => {
    const rows = await query<{ id: string; code_hash: string }>(
      'SELECT id, code_hash FROM hms.user_mfa_backup_codes WHERE auth_user_id = $1 AND used_at IS NULL', [signIn.userId]);
    const match = rows.rows.find((r) => backupCodeMatches(code, r.code_hash));
    if (!match) throw new MfaServiceError('That backup code is not right, or it was already used.');
    await query('UPDATE hms.user_mfa_backup_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL', [match.id]);
    // The phone is lost: remove the old authenticator; the user sets up a new one next.
    await removeAuthenticator(signIn.userId);
    const p = await policy(signIn.userId);
    await audit(p.organization_id, signIn.userId, 'user.mfa_backup_code_used', signIn.userId, { authenticatorRemoved: true });
    return { authenticatorRemoved: true, next: p.admin ? 'setup' : null };
  });
}

async function removeAuthenticator(authUserId: string) {
  const listed = await asService('GET', `/admin/users/${encodeURIComponent(authUserId)}/factors`) as Factor[] | null;
  for (const f of (listed ?? []).filter((x) => x.factor_type === 'totp')) {
    await asService('DELETE', `/admin/users/${encodeURIComponent(authUserId)}/factors/${encodeURIComponent(f.id)}`);
  }
  await transaction(async (client) => {
    await client.query('DELETE FROM hms.user_mfa WHERE auth_user_id = $1', [authUserId]);
    await client.query('DELETE FROM hms.user_mfa_backup_codes WHERE auth_user_id = $1 AND used_at IS NULL', [authUserId]);
  });
}

export async function turnOff(signIn: { token: string; userId: string; aal: string | null }) {
  const p = await policy(signIn.userId);
  if (p.admin) throw new ForbiddenError('Administrators must keep the authenticator on.');
  if (!p.enrolled) throw new ConflictError('The authenticator is not switched on.');
  if (signIn.aal !== 'aal2') throw new ForbiddenError('Confirm a code from your authenticator first.');
  await removeAuthenticator(signIn.userId);
  await audit(p.organization_id, signIn.userId, 'user.mfa_disabled', signIn.userId);
  return { enrolled: false };
}

/** Users & Access: an administrator removes someone's authenticator (lost phone). */
export async function adminReset(actor: { userId: string; organizationId: string }, appUserId: string, body: unknown) {
  const reason = typeof (body as { reason?: unknown })?.reason === 'string' ? (body as { reason: string }).reason.trim() : '';
  if (reason.length < 3) throw new ValidationError('Give a short reason.');
  const target = await query<{ auth_user_id: string | null }>(
    'SELECT u.auth_user_id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.id = $1 LIMIT 1',
    [appUserId, actor.organizationId]);
  const authUserId = target.rows[0]?.auth_user_id;
  if (!authUserId) throw new NotFoundError('This user was not found in your organization.');
  if (authUserId === actor.userId) throw new ConflictError('You cannot reset your own authenticator here. Use a backup code, or ask another administrator.');
  await removeAuthenticator(authUserId);
  await transaction((client) => writeAuditEvent(client, {
    organizationId: actor.organizationId, authUserId: actor.userId, action: 'user.mfa_reset',
    entityType: 'app_users', entityId: appUserId, newValues: { authenticatorRemoved: true }, reason,
  }));
  return { id: appUserId, authenticatorRemoved: true };
}

/** For Users & Access lists: does this account have an authenticator? */
export async function enrolledFor(appUserId: string) {
  const r = await query<{ enrolled: boolean }>(
    `SELECT ${MFA_ENROLLED_SQL('u.auth_user_id')} AS enrolled FROM hms.app_users u WHERE u.id = $1`, [appUserId]);
  return r.rows[0]?.enrolled ?? false;
}

/** After a password sign-in: does this account still have to confirm a code or set one up? */
export async function stepAfterPassword(authUserId: string | null): Promise<MfaStep> {
  if (!authUserId) return null;
  const p = await policy(authUserId);
  return mfaStep({ enrolled: p.enrolled, admin: p.admin }, 'aal1');
}
