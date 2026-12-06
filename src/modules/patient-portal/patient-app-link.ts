// Patient app Step 2 (owner decision 2026-12-05, PATIENT-APP-PLAN.md decision 1): the reception code.
// Reception checks the patient's ID card, then gives a one-time code (24 hours). The patient types it in the
// app; the login is then linked to that hospital record. Every link records who gave the code and when.
//   Staff (patient_app_links.manage):
//     GET  /api/v1/patients/{patientId}/app-link          who is linked, and whether a code is waiting
//     POST /api/v1/patients/{patientId}/app-link/code     a new code (an older open code stops working)
//     POST /api/v1/patients/{patientId}/app-link/unlink   { reason }  ends the link and any open code
//   Patient (signed in to the app, not yet linked):
//     POST /api/v1/patients/me/link                       { code }
// Codes are kept only as SHA-256 hashes. 5 wrong codes in 15 minutes lock the login for 15 minutes, and
// every failure gives the same answer, so nobody can learn whether a code exists.
import { createHash, randomInt } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { getAuthenticatedUserId } from '@/lib/auth';
import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { assertNotLocked, clearBucket, recordAttempt } from '@/lib/login-rate-limit';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

export const CODE_HOURS = 24;
export const CODE_TRIES = 5;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: easy to read out and type
export const WRONG_CODE = 'This code is not right, or it was already used or has expired. Ask reception for a new code.';

export function newLinkCode(): string {
  const chars = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}
/** Spaces, dashes and lower case do not matter when the patient types the code. */
export const normalizeLinkCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const hashLinkCode = (code: string) => createHash('sha256').update(`hms-patient-app:${normalizeLinkCode(code)}`).digest('hex');
const codeBucket = (authUserId: string) => `patient-link:${createHash('sha256').update(authUserId).digest('hex')}`;

type Auth = { userId: string; organizationId: string };

async function patientInOrganization(patientId: string, organizationId: string) {
  if (!z.uuid().safeParse(patientId).success) throw new NotFoundError('Patient not found.');
  const p = await query<{ id: string }>('SELECT id FROM hms.patients WHERE id = $1 AND organization_id = $2', [patientId, organizationId]);
  if (!p.rows[0]) throw new NotFoundError('Patient not found.');
}

export async function getAppLink(auth: Auth, patientId: string) {
  await patientInOrganization(patientId, auth.organizationId);
  const link = await query<{ login: string | null; linked_at: Date | null; linked_by: string | null; linked_method: string | null }>(`
    SELECT COALESCE(u.email, u.phone, u.username) AS login, COALESCE(l.linked_at, l.created_at) AS linked_at, l.linked_method,
      (SELECT COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) FROM hms.staff s WHERE s.user_id = l.linked_by_user_id LIMIT 1) AS linked_by
    FROM hms.patient_user_links l JOIN hms.app_users u ON u.id = l.user_id
    WHERE l.patient_id = $1 AND l.organization_id = $2 AND l.active AND l.relationship_type = 'self' LIMIT 1`, [patientId, auth.organizationId]);
  const code = await query<{ expires_at: Date }>(`SELECT expires_at FROM hms.patient_app_link_codes WHERE patient_id = $1 AND organization_id = $2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [patientId, auth.organizationId]);
  const l = link.rows[0];
  return {
    linked: Boolean(l),
    login: l?.login ?? null, linkedAt: l?.linked_at ? new Date(l.linked_at).toISOString() : null, linkedBy: l?.linked_by ?? null,
    linkedMethod: l ? l.linked_method ?? 'before codes' : null,
    codeWaitingUntil: code.rows[0] ? new Date(code.rows[0].expires_at).toISOString() : null,
  };
}

export async function giveAppCode(auth: Auth, patientId: string) {
  await patientInOrganization(patientId, auth.organizationId);
  return transaction(async (client) => {
    await client.query('SELECT 1 FROM hms.patients WHERE id = $1 FOR UPDATE', [patientId]);
    const linked = await client.query(`SELECT 1 FROM hms.patient_user_links WHERE patient_id = $1 AND active AND relationship_type = 'self'`, [patientId]);
    if (linked.rowCount) throw new ConflictError('This patient already has an app login. Unlink it first if the patient has a new phone or account.');
    const me = await client.query<{ id: string }>('SELECT id FROM hms.app_users WHERE auth_user_id = $1', [auth.userId]);
    if (!me.rows[0]) throw new ValidationError('Your account could not be found. Sign in again.');
    await client.query(`UPDATE hms.patient_app_link_codes SET revoked_at = now(), revoked_by_user_id = $2 WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [patientId, me.rows[0].id]);
    let code = newLinkCode();
    for (let i = 0; i < 5; i++) { // a clash with an open code is very unlikely; try again if it happens
      const clash = await client.query('SELECT 1 FROM hms.patient_app_link_codes WHERE code_hash = $1 AND used_at IS NULL AND revoked_at IS NULL', [hashLinkCode(code)]);
      if (!clash.rowCount) break;
      code = newLinkCode();
    }
    const saved = await client.query<{ id: string; expires_at: Date }>(`INSERT INTO hms.patient_app_link_codes (organization_id, patient_id, code_hash, created_by_user_id, expires_at)
      VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5)) RETURNING id, expires_at`, [auth.organizationId, patientId, hashLinkCode(code), me.rows[0].id, CODE_HOURS]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'patient_app.code_given', entityType: 'patient_app_link_codes',
      entityId: saved.rows[0].id, patientId, newValues: { expiresAt: saved.rows[0].expires_at, idChecked: true } });
    // The code itself is shown once, now; only its hash is kept.
    return { code, expiresAt: new Date(saved.rows[0].expires_at).toISOString() };
  });
}

const unlinkSchema = z.object({ reason: z.string().trim().min(3, 'Write why the app login is unlinked.').max(500) }).strict();
export async function unlinkApp(auth: Auth, patientId: string, raw: unknown) {
  await patientInOrganization(patientId, auth.organizationId);
  const parsed = unlinkSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Write why the app login is unlinked.');
  return transaction(async (client) => {
    const me = await client.query<{ id: string }>('SELECT id FROM hms.app_users WHERE auth_user_id = $1', [auth.userId]);
    const ended = await client.query<{ id: string }>(`UPDATE hms.patient_user_links SET active = false, unlinked_at = now(), unlinked_by_user_id = $2, unlink_reason = $3, updated_at = now()
      WHERE patient_id = $1 AND active AND relationship_type = 'self' RETURNING id`, [patientId, me.rows[0]?.id ?? null, parsed.data.reason]);
    await client.query(`UPDATE hms.patient_app_link_codes SET revoked_at = now(), revoked_by_user_id = $2 WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [patientId, me.rows[0]?.id ?? null]);
    if (!ended.rowCount) throw new ConflictError('This patient has no app login to unlink.');
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'patient_app.unlinked', entityType: 'patient_user_links',
      entityId: ended.rows[0].id, patientId, reason: parsed.data.reason, newValues: { active: false } });
    return { linked: false };
  });
}

/** Uses an open code for this app user inside the caller's transaction: marks it used, links the record and
 *  writes the audit row. Returns null (nothing changed) when the code is wrong, used, expired, revoked, or the
 *  record is already linked to another login. Shared by "link my record" and sign-up with a code. */
export async function useCodeInTransaction(client: PoolClient, appUserId: string, code: string, audit: Record<string, unknown>) {
  const found = await client.query<{ id: string; organization_id: string; patient_id: string; created_by_user_id: string }>(`SELECT id, organization_id, patient_id, created_by_user_id FROM hms.patient_app_link_codes
    WHERE code_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`, [hashLinkCode(code)]);
  const row = found.rows[0];
  if (!row) return null;
  const taken = await client.query(`SELECT 1 FROM hms.patient_user_links WHERE patient_id = $1 AND active AND relationship_type = 'self'`, [row.patient_id]);
  if (taken.rowCount) return null; // linked to someone else meanwhile: same answer as a wrong code
  await client.query('UPDATE hms.patient_app_link_codes SET used_at = now(), used_by_user_id = $2 WHERE id = $1', [row.id, appUserId]);
  const link = await client.query<{ id: string }>(`INSERT INTO hms.patient_user_links (organization_id, user_id, patient_id, relationship_type, active, linked_method, linked_by_user_id, linked_at, link_code_id, unlinked_at, unlinked_by_user_id, unlink_reason)
    VALUES ($1, $2, $3, 'self', true, 'reception_code', $4, now(), $5, NULL, NULL, NULL)
    ON CONFLICT (user_id, patient_id) DO UPDATE SET active = true, linked_method = 'reception_code', linked_by_user_id = EXCLUDED.linked_by_user_id, linked_at = now(),
      link_code_id = EXCLUDED.link_code_id, unlinked_at = NULL, unlinked_by_user_id = NULL, unlink_reason = NULL, updated_at = now()
    RETURNING id`, [row.organization_id, appUserId, row.patient_id, row.created_by_user_id, row.id]);
  // The patient has no staff record, so the audit row is written directly with their app user.
  await client.query(`INSERT INTO hms.audit_logs (organization_id, user_id, patient_id, action, entity_type, entity_id, new_values)
    VALUES ($1, $2, $3, 'patient_app.linked', 'patient_user_links', $4, $5::jsonb)`, [row.organization_id, appUserId, row.patient_id, link.rows[0].id, JSON.stringify({ ...audit, codeId: row.id })]);
  return { patientId: row.patient_id, organizationId: row.organization_id };
}

const linkSchema = z.object({ code: z.string().trim().min(4).max(20) }).strict();
/** The patient types the code in the app. */
export async function linkWithCode(authUserId: string, raw: unknown) {
  const bucket = codeBucket(authUserId);
  await assertNotLocked([bucket]);
  const parsed = linkSchema.safeParse(raw ?? {});
  const wrong = async () => { await recordAttempt(bucket, CODE_TRIES); return new ValidationError(WRONG_CODE); };
  if (!parsed.success || normalizeLinkCode(parsed.data.code).length !== 8) throw await wrong();
  const user = await query<{ id: string }>(`SELECT id FROM hms.app_users WHERE auth_user_id = $1 AND status = 'active'`, [authUserId]);
  if (!user.rows[0]) throw new ValidationError('Sign in again, then type the code.');
  const appUserId = user.rows[0].id;
  const outcome = await transaction(async (client) => {
    const already = await client.query(`SELECT 1 FROM hms.patient_user_links WHERE user_id = $1 AND active AND relationship_type = 'self'`, [appUserId]);
    if (already.rowCount) throw new ConflictError('This app login is already linked to a hospital record.');
    return (await useCodeInTransaction(client, appUserId, parsed.data.code, { method: 'reception_code' })) ? { linked: true } : null;
  });
  if (!outcome) throw await wrong();
  await clearBucket(bucket);
  return outcome;
}

export async function getAppLinkHandler(req: NextRequest, patientId: string) {
  try { const auth = await requirePermission(req, 'patient_app_links.manage'); return successResponse(await getAppLink(auth, patientId)); } catch (e) { return errorResponse(e); }
}
export async function giveAppCodeHandler(req: NextRequest, patientId: string) {
  try { const auth = await requirePermission(req, 'patient_app_links.manage'); return successResponse(await giveAppCode(auth, patientId), 201); } catch (e) { return errorResponse(e); }
}
export async function unlinkAppHandler(req: NextRequest, patientId: string) {
  try { const auth = await requirePermission(req, 'patient_app_links.manage'); return successResponse(await unlinkApp(auth, patientId, await req.json().catch(() => ({})))); } catch (e) { return errorResponse(e); }
}
export async function linkWithCodeHandler(req: NextRequest) {
  try { return successResponse(await linkWithCode(await getAuthenticatedUserId(req), await req.json().catch(() => ({})))); } catch (e) { return errorResponse(e); }
}
