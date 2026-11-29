// Account administration for Users & Access (backlog 2026-11-21 item 5). Access stays role-based;
// these are the account-level actions an administrator needs, each audited:
//   POST /api/v1/users/{userId}/account/profile              users.update  name + phone
//   POST /api/v1/users/{userId}/account/suspend              users.update  blocks sign-in and every API call at once
//   POST /api/v1/users/{userId}/account/reactivate           users.update
//   POST /api/v1/users/{userId}/account/temporary-password   users.update  must be changed at next sign-in
//   POST /api/v1/users/{userId}/account/mfa-reset            users.update  removes the authenticator (lost phone), with a reason
//   GET  /api/v1/users/{userId}/account/history              users.read    audit trail of account and role changes
// Role start/end dates use the existing PATCH /users/{userId}/roles/{userRoleId} (already audited).
//
// Suspension sets app_users.status = 'suspended' (every request checks it, so open sessions stop
// working immediately) and bans the Supabase login so it cannot sign in or refresh a session.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { adminReset, enrolledFor } from '@/modules/mfa/mfa.service';
import { temporaryPasswordProblem, updateAuthLogin } from '@/modules/staff/staff-onboarding';

type Auth = { userId: string; organizationId: string };
type AccountRow = {
  id: string; auth_user_id: string | null; email: string | null; phone: string | null; status: string;
  staff_id: string; first_name: string | null; middle_name: string | null; last_name: string | null; display_name: string | null;
};
export type AuthAdmin = { updateAuthLogin: typeof updateAuthLogin };

const BAN_FOREVER = '876000h';
const uuid = z.uuid();
const nameField = z.string().trim().max(120);

export const profileSchema = z.object({
  firstName: nameField.min(1, 'Enter the first name.'),
  fatherName: nameField.nullable().optional(),
  grandfatherName: nameField.nullable().optional(),
  phone: z.string().trim().max(30).regex(/^\+?[\d\s()-]{7,30}$/, 'Enter a valid phone number.').nullable().optional().or(z.literal('')),
}).strict();
const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Give a short reason.').max(500) }).strict();
const optionalReasonSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();
const passwordSchema = z.object({ temporaryPassword: z.string() }).strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid request.', parsed.error.issues);
  return parsed.data;
}

/** Locks the account and its staff record in this organization. */
async function lockAccount(client: PoolClient, organizationId: string, userId: string): Promise<AccountRow> {
  if (!uuid.safeParse(userId).success) throw new ValidationError('User id must be a valid identifier.');
  const found = await client.query<AccountRow>(`
    SELECT u.id, u.auth_user_id, u.email, u.phone, u.status, s.id AS staff_id, s.first_name, s.middle_name, s.last_name, s.display_name
    FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.id = $1
    ORDER BY s.updated_at DESC LIMIT 1
    FOR UPDATE OF u, s
  `, [userId, organizationId]);
  if (!found.rows[0]) throw new NotFoundError('This user was not found in your organization.');
  return found.rows[0];
}

function isSelf(auth: Auth, account: AccountRow) {
  return account.auth_user_id === auth.userId;
}

export async function getAccountProfile(auth: Auth, userId: string) {
  const row = await transaction((client) => lockAccount(client, auth.organizationId, userId));
  return { id: row.id, firstName: row.first_name ?? '', fatherName: row.middle_name ?? '', grandfatherName: row.last_name ?? '', phone: row.phone ?? '', email: row.email, status: row.status, isSelf: isSelf(auth, row), mfaEnabled: await enrolledFor(row.id) };
}

export async function updateAccountProfile(auth: Auth, userId: string, body: unknown) {
  const data = parse(profileSchema, body);
  return transaction(async (client) => {
    const account = await lockAccount(client, auth.organizationId, userId);
    const next = { first_name: data.firstName, middle_name: data.fatherName?.trim() || null, last_name: data.grandfatherName?.trim() || null, phone: data.phone?.trim() || null };
    const old = { first_name: account.first_name, middle_name: account.middle_name, last_name: account.last_name, phone: account.phone };
    await client.query(`UPDATE hms.staff SET first_name = $2, middle_name = $3, last_name = $4,
      display_name = NULLIF(btrim(concat_ws(' ', $2::text, $3::text, $4::text)), ''), updated_at = now() WHERE id = $1`,
    [account.staff_id, next.first_name, next.middle_name, next.last_name]);
    await client.query('UPDATE hms.app_users SET phone = $2, updated_at = now() WHERE id = $1', [account.id, next.phone]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'user.profile_updated',
      entityType: 'app_users', entityId: account.id, oldValues: old, newValues: next });
    return { id: account.id, ...next };
  });
}

export async function suspendAccount(auth: Auth, userId: string, body: unknown, admin: AuthAdmin = { updateAuthLogin }) {
  const { reason } = parse(reasonSchema, body);
  const account = await transaction(async (client) => {
    const row = await lockAccount(client, auth.organizationId, userId);
    if (isSelf(auth, row)) throw new ConflictError('You cannot suspend your own account.');
    if (row.status === 'suspended') throw new ConflictError('This account is already suspended.');
    await client.query("UPDATE hms.app_users SET status = 'suspended', updated_at = now() WHERE id = $1", [row.id]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'user.suspended',
      entityType: 'app_users', entityId: row.id, oldValues: { status: row.status }, newValues: { status: 'suspended' }, reason });
    return row;
  });
  // The database change already blocks every request; the ban also stops sign-in and session refresh.
  let signInBlocked = true;
  if (account.auth_user_id) {
    try { await admin.updateAuthLogin(account.auth_user_id, { ban_duration: BAN_FOREVER }); } catch { signInBlocked = false; }
  }
  return { id: account.id, status: 'suspended', signInBlocked };
}

export async function reactivateAccount(auth: Auth, userId: string, body: unknown, admin: AuthAdmin = { updateAuthLogin }) {
  const { reason } = parse(optionalReasonSchema, body);
  const current = await transaction((client) => lockAccount(client, auth.organizationId, userId));
  if (current.status === 'active') throw new ConflictError('This account is already active.');
  // Lift the sign-in ban first: if that fails the account stays suspended and nothing is half-done.
  if (current.auth_user_id) await admin.updateAuthLogin(current.auth_user_id, { ban_duration: 'none' });
  return transaction(async (client) => {
    const row = await lockAccount(client, auth.organizationId, userId);
    await client.query("UPDATE hms.app_users SET status = 'active', updated_at = now() WHERE id = $1", [row.id]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'user.reactivated',
      entityType: 'app_users', entityId: row.id, oldValues: { status: row.status }, newValues: { status: 'active' }, reason: reason || undefined });
    return { id: row.id, status: 'active' };
  });
}

export async function setTemporaryPassword(auth: Auth, userId: string, body: unknown, admin: AuthAdmin = { updateAuthLogin }) {
  const { temporaryPassword } = parse(passwordSchema, body);
  const account = await transaction((client) => lockAccount(client, auth.organizationId, userId));
  if (account.auth_user_id === auth.userId) throw new ConflictError('Change your own password from your profile instead.');
  if (!account.auth_user_id) throw new ConflictError('This account has no sign-in login.');
  const problem = temporaryPasswordProblem(temporaryPassword, account.email ?? '');
  if (problem) throw new ValidationError(problem);
  await admin.updateAuthLogin(account.auth_user_id, { password: temporaryPassword, app_metadata: { must_change_password: true } });
  await transaction((client) => writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'user.temporary_password_set',
    entityType: 'app_users', entityId: account.id, newValues: { mustChangePassword: true } }));
  return { id: account.id, mustChangePassword: true };
}

const ACTION_LABELS: Record<string, string> = {
  'user.created': 'Account created', 'user.updated': 'Account details changed', 'user.profile_updated': 'Name or phone changed', 'PROFILE_UPDATED': 'Profile updated by the user',
  'user.suspended': 'Account suspended', 'user.reactivated': 'Account reactivated', 'user.temporary_password_set': 'Temporary password set',
  'user.mfa_enabled': 'Authenticator switched on', 'user.mfa_disabled': 'Authenticator switched off', 'user.mfa_reset': 'Authenticator reset by an administrator', 'user.mfa_backup_code_used': 'Backup code used (authenticator removed)',
  'user.role.assigned': 'Role assigned', 'user_role.assigned': 'Role assigned', 'user.role.updated': 'Role dates or scope changed', 'user.role.removed': 'Role removed',
};

export async function accountHistory(organizationId: string, userId: string) {
  if (!uuid.safeParse(userId).success) throw new ValidationError('User id must be a valid identifier.');
  const member = await query('SELECT 1 FROM hms.staff WHERE user_id = $1 AND organization_id = $2', [userId, organizationId]);
  if (!member.rowCount) throw new NotFoundError('This user was not found in your organization.');
  const result = await query<{ id: string; action: string; occurred_at: Date; reason: string | null; old_values: unknown; new_values: unknown; actor: string | null }>(`
    SELECT a.id, a.action, a.occurred_at, a.reason, a.old_values, a.new_values,
      NULLIF(coalesce(NULLIF(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)), '') AS actor
    FROM hms.audit_logs a
    LEFT JOIN hms.staff s ON s.user_id = a.user_id AND s.organization_id = a.organization_id
    WHERE a.organization_id = $2
      AND (a.entity_id = $1 OR a.entity_id IN (SELECT ur.id FROM hms.user_roles ur WHERE ur.user_id = $1))
      AND a.entity_type IN ('app_users', 'app_user', 'user_roles')
    ORDER BY a.occurred_at DESC LIMIT 100
  `, [userId, organizationId]);
  return result.rows.map((row) => ({
    id: row.id, action: row.action, label: ACTION_LABELS[row.action] ?? row.action.replaceAll(/[._]/g, ' '),
    at: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : row.occurred_at, by: row.actor, reason: row.reason,
    oldValues: row.old_values, newValues: row.new_values,
  }));
}

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function accountActionHandler(req: NextRequest, { userId, action }: { userId: string; action: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.USERS.UPDATE);
    const body = await readBody(req);
    if (action === 'profile') return successResponse(await updateAccountProfile(auth, userId, body));
    if (action === 'suspend') return successResponse(await suspendAccount(auth, userId, body));
    if (action === 'reactivate') return successResponse(await reactivateAccount(auth, userId, body));
    if (action === 'temporary-password') return successResponse(await setTemporaryPassword(auth, userId, body));
    if (action === 'mfa-reset') return successResponse(await adminReset(auth, userId, body));
    throw new NotFoundError(`Unknown account action '${action}'.`);
  } catch (error) { return errorResponse(error); }
}

export async function accountHistoryHandler(req: NextRequest, { userId, action = 'history' }: { userId: string; action?: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.USERS.READ);
    if (action === 'profile') return successResponse(await getAccountProfile(auth, userId));
    if (action !== 'history') throw new NotFoundError(`Unknown account view '${action}'.`);
    return successResponse(await accountHistory(auth.organizationId, userId));
  } catch (error) { return errorResponse(error); }
}
