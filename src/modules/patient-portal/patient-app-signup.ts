// Patient app sign-up with the reception code (owner decision 2026-12-06). Public sign-up stays off; a new
// patient can only create an app login with a valid, unused code that reception gave after checking their ID.
//   POST /api/v1/auth/register-with-code   { code, email, password, phone?, locale? }
// The code is checked first, so a wrong code never creates a login. The login, the app account and the link
// to the hospital record are then made together; if any step fails the new login is removed again. The code
// limits are the same as "link my record": one use, 24 hours, and 5 wrong codes lock this device's address
// and this email for 15 minutes, with one answer for every failure. The name comes from the hospital record,
// not from the app. Existing logins still link with POST /api/v1/patients/me/link.
import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { query, transaction } from '@/lib/database';
import { ConflictError, ValidationError } from '@/lib/errors';
import { assertNotLocked, clearBucket, clientIp, guardRegister, recordAttempt } from '@/lib/login-rate-limit';
import { errorResponse, successResponse } from '@/lib/response';
import { login } from '@/modules/auth/auth.service';
import { CODE_TRIES, WRONG_CODE, hashLinkCode, normalizeLinkCode, useCodeInTransaction } from './patient-app-link';

export const signupSchema = z.object({
  code: z.string().trim().min(1, 'Type the code from reception.').max(20),
  email: z.string().trim().toLowerCase().max(320).pipe(z.email('Enter a valid email address.')),
  password: z.string().min(8, 'The password needs at least 8 characters.').max(200),
  phone: z.string().trim().max(40).nullable().optional(),
  locale: z.enum(['en', 'so']).optional(),
  /** Older app versions send a name; the hospital record's name is used instead. */
  fullName: z.string().max(150).nullable().optional(),
}).strict();

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
export const ALREADY_HAS_LOGIN = 'An app account with this email already exists. Sign in, then use "Link my hospital record" with the code.';

function supabaseAdmin() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error('Account administration is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}

/** Creates the sign-in login with the service key (works while public sign-up is off). */
async function createPatientLogin(email: string, password: string, fullName: string): Promise<string> {
  const { url, headers } = supabaseAdmin();
  const response = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers, cache: 'no-store',
    // The reception code proves who the patient is, so the login is usable at once.
    body: JSON.stringify({ email, password, email_confirm: true, app_metadata: { patient_app: true }, user_metadata: { full_name: fullName } }),
  });
  const body = await response.json().catch(() => ({})) as { id?: string; msg?: string; message?: string; error_code?: string };
  if (response.status === 422 && /already|exists|registered/i.test(`${body.msg ?? ''} ${body.message ?? ''} ${body.error_code ?? ''}`)) throw new ConflictError(ALREADY_HAS_LOGIN);
  if (response.status === 422 || response.status === 400) {
    const message = `${body.msg ?? body.message ?? ''}`;
    throw new ValidationError(/password/i.test(message) ? 'Choose a stronger password: at least 8 characters, not a common word.' : 'The account could not be created with these details.');
  }
  if (!response.ok || !body.id) throw new Error(`Login creation failed (${response.status}).`);
  return body.id;
}
async function deletePatientLogin(authUserId: string) {
  const { url, headers } = supabaseAdmin();
  await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, { method: 'DELETE', headers, cache: 'no-store' }).catch(() => undefined);
}

type Deps = {
  createLogin: (email: string, password: string, fullName: string) => Promise<string>;
  deleteLogin: (authUserId: string) => Promise<void>;
  signIn: (input: { identifier: string; password: string }) => Promise<unknown>;
};
const realDeps: Deps = { createLogin: createPatientLogin, deleteLogin: deletePatientLogin, signIn: login };

export async function signUpWithCode(req: Pick<NextRequest, 'headers'>, raw: unknown, deps: Deps = realDeps) {
  const parsed = signupSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Check the sign-up details.');
  const { code, email, password, phone, locale } = parsed.data;
  const ip = clientIp(req);
  const buckets = [`patient-signup:email:${sha(email)}`, ...(ip ? [`patient-signup:ip:${sha(ip)}`] : [])];
  await assertNotLocked(buckets);
  await guardRegister(req);
  const wrong = async () => { for (const bucket of buckets) await recordAttempt(bucket, CODE_TRIES); return new ValidationError(WRONG_CODE); };
  if (normalizeLinkCode(code).length !== 8) throw await wrong();

  // 1. The code must be open before anything is created.
  const open = await query<{ name: string }>(`SELECT concat_ws(' ', p.first_name, p.middle_name, p.last_name) AS name
    FROM hms.patient_app_link_codes c JOIN hms.patients p ON p.id = c.patient_id
    WHERE c.code_hash = $1 AND c.used_at IS NULL AND c.revoked_at IS NULL AND c.expires_at > now()
      AND NOT EXISTS (SELECT 1 FROM hms.patient_user_links l WHERE l.patient_id = c.patient_id AND l.active AND l.relationship_type = 'self')`, [hashLinkCode(code)]);
  if (!open.rows[0]) throw await wrong();
  const taken = await query('SELECT 1 FROM hms.app_users WHERE lower(email) = $1', [email]);
  if (taken.rowCount) throw new ConflictError(ALREADY_HAS_LOGIN);

  // 2. Login, app account and link together; undo the login if the rest fails.
  const fullName = open.rows[0].name.trim() || 'Patient';
  const authUserId = await deps.createLogin(email, password, fullName);
  try {
    await transaction(async (client) => {
      const user = await client.query<{ id: string }>(`INSERT INTO hms.app_users (auth_user_id, username, email, phone, status, locale, metadata)
        VALUES ($1, $2, $3, $4, 'active', $5, $6::jsonb) RETURNING id`,
      [authUserId, `patient_${authUserId.replaceAll('-', '').slice(0, 16)}`, email, phone?.trim() || null, locale ?? 'en', JSON.stringify({ displayName: fullName, signedUpWith: 'reception_code' })]);
      const linked = await useCodeInTransaction(client, user.rows[0].id, code, { method: 'reception_code', signup: true });
      if (!linked) throw new ValidationError(WRONG_CODE); // used by someone else a moment ago
    });
  } catch (error) {
    await deps.deleteLogin(authUserId);
    throw error;
  }
  for (const bucket of buckets) await clearBucket(bucket);
  // 3. Signed in at once.
  return deps.signIn({ identifier: email, password });
}

export async function signUpWithCodeHandler(req: NextRequest) {
  try { return successResponse(await signUpWithCode(req, await req.json().catch(() => ({}))), 201); } catch (e) { return errorResponse(e); }
}
