// Staff onboarding (owner decision 2026-11-18): from a staff profile an administrator creates
// the person's login (email + temporary password, must be changed at first sign-in), links it to
// the staff record and assigns roles — in one audited step.
//   POST /api/v1/staff/{staffId}/login   users.create + staff.user_link.manage + users.role.manage
// The temporary password is never stored or logged by the HMS; Supabase Auth holds the hash.
// app_metadata.must_change_password (server-controlled, signed into the JWT) locks every API
// except POST /profile/password until the person sets their own password.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requireAllPermissions } from '@/lib/authorization';
import { transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from '@/lib/staff-access';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

type Auth = { userId: string; organizationId: string };

/** Temporary password rules (also shown in the UI): 10-72 chars, a letter and a digit, not the email. */
export function temporaryPasswordProblem(password: string, email: string): string | null {
  if (password.length < 10) return 'The temporary password must be at least 10 characters.';
  if (password.length > 72) return 'The temporary password must be at most 72 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'The temporary password must contain letters and digits.';
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 3 && password.toLowerCase().includes(local)) return 'The temporary password must not contain the email name.';
  return null;
}

export const onboardingSchema = z.object({
  // Trim first: pasted addresses often carry spaces.
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  temporaryPassword: z.string(),
  roleIds: z.array(z.uuid()).min(1, 'Choose at least one role.').max(5, 'Choose at most five roles.'),
}).strict();

function supabaseAdmin() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error('Account administration is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}

export async function createAuthLogin(email: string, password: string, fullName: string): Promise<string> {
  const { url, headers } = supabaseAdmin();
  const response = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers, cache: 'no-store',
    body: JSON.stringify({ email, password, email_confirm: true, app_metadata: { must_change_password: true }, user_metadata: { full_name: fullName } }),
  });
  const body = await response.json().catch(() => ({})) as { id?: string; msg?: string; message?: string; error_code?: string };
  if (response.status === 422 && /already|exists|registered/i.test(`${body.msg ?? ''} ${body.message ?? ''} ${body.error_code ?? ''}`)) {
    throw new ConflictError('A login with this email already exists.');
  }
  if (response.status === 422 || response.status === 400) throw new ValidationError(body.msg ?? body.message ?? 'The login could not be created with these details.');
  if (!response.ok || !body.id) throw new Error(`Login creation failed (${response.status}).`);
  return body.id;
}

/** Updates a Supabase login: new password, ban/unban (ban_duration '876000h' / 'none'), app_metadata. */
export async function updateAuthLogin(authUserId: string, patch: { password?: string; ban_duration?: string; app_metadata?: Record<string, unknown> }) {
  const { url, headers } = supabaseAdmin();
  const response = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
    method: 'PUT', headers, cache: 'no-store', body: JSON.stringify(patch),
  });
  if (response.ok) return;
  const body = await response.json().catch(() => ({})) as { msg?: string; message?: string };
  if (response.status === 422 || response.status === 400) throw new ValidationError(body.msg ?? body.message ?? 'The login could not be updated.');
  if (response.status === 404) throw new NotFoundError('The login for this account was not found in the sign-in service.');
  throw new Error(`Login update failed (${response.status}).`);
}

export async function deleteAuthLogin(authUserId: string) {
  const { url, headers } = supabaseAdmin();
  await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, { method: 'DELETE', headers, cache: 'no-store' }).catch(() => undefined);
}

type StaffRow = { id: string; user_id: string | null; display_name: string | null; first_name: string | null; last_name: string | null; active: boolean };

export async function onboardStaffLogin(auth: Auth, staffId: string, body: unknown, deps = { createAuthLogin, deleteAuthLogin }) {
  if (!z.uuid().safeParse(staffId).success) throw new ValidationError('Staff id must be a valid identifier.');
  const parsed = onboardingSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid login details.', parsed.error.issues);
  const { email, temporaryPassword, roleIds } = parsed.data;
  const problem = temporaryPasswordProblem(temporaryPassword, email);
  if (problem) throw new ValidationError(problem);
  const uniqueRoles = [...new Set(roleIds)];

  // Read-only checks before anything is created outside the database.
  const pre = await transaction(async (client) => {
    const s = await client.query<StaffRow>(`SELECT s.id, s.user_id, s.display_name, s.first_name, s.last_name, ${ACTIVE_STAFF_EMPLOYMENT_SQL} AS active
      FROM hms.staff s WHERE s.id = $1 AND s.organization_id = $2`, [staffId, auth.organizationId]);
    const staff = s.rows[0];
    if (!staff) throw new NotFoundError('Staff member was not found in this organization.');
    if (!staff.active) throw new ConflictError('Only currently employed staff can be given a login.');
    if (staff.user_id) throw new ConflictError('This staff member already has a login.');
    const roles = await client.query<{ id: string; code: string; name: string }>(`SELECT id, code, name FROM hms.roles
      WHERE id = ANY($1::uuid[]) AND organization_id = $2 AND active`, [uniqueRoles, auth.organizationId]);
    if (roles.rowCount !== uniqueRoles.length) throw new ValidationError('One or more roles are not active roles of this organization.');
    const taken = await client.query('SELECT 1 FROM hms.app_users WHERE lower(email) = $1 LIMIT 1', [email]);
    if (taken.rowCount) throw new ConflictError('A login with this email already exists.');
    return { staff, roles: roles.rows };
  });
  const fullName = pre.staff.display_name?.trim() || [pre.staff.first_name, pre.staff.last_name].filter(Boolean).join(' ') || email;

  const authUserId = await deps.createAuthLogin(email, temporaryPassword, fullName);
  try {
    return await transaction(async (client) => {
      const locked = await client.query<StaffRow>('SELECT id, user_id FROM hms.staff WHERE id = $1 AND organization_id = $2 FOR UPDATE', [staffId, auth.organizationId]);
      if (!locked.rows[0]) throw new NotFoundError('Staff member was not found in this organization.');
      if (locked.rows[0].user_id) throw new ConflictError('This staff member already has a login.');
      const user = await client.query<{ id: string }>(`INSERT INTO hms.app_users (auth_user_id, username, email, status, locale, metadata)
        VALUES ($1, $2, $3, 'active', 'en', $4::jsonb) RETURNING id`, [authUserId, email, email, JSON.stringify({ onboardedFromStaffId: staffId })]);
      const appUserId = user.rows[0].id;
      await client.query('UPDATE hms.staff SET user_id = $1, updated_at = now() WHERE id = $2 AND organization_id = $3 AND user_id IS NULL', [appUserId, staffId, auth.organizationId]);
      for (const role of pre.roles) {
        await client.query('INSERT INTO hms.user_roles (user_id, role_id, facility_id, department_id, starts_at, ends_at, active) VALUES ($1, $2, NULL, NULL, now(), NULL, true)', [appUserId, role.id]);
      }
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'staff.login_created', entityType: 'staff', entityId: staffId,
        newValues: { email, appUserId, roles: pre.roles.map((r) => r.code), mustChangePassword: true } });
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'staff.user_linked', entityType: 'staff', entityId: staffId, newValues: { linkState: 'linked' } });
      for (const role of pre.roles) {
        await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'user_role.assigned', entityType: 'app_users', entityId: appUserId, newValues: { roleId: role.id, roleCode: role.code } });
      }
      return { staffId, appUserId, email, roles: pre.roles.map((r) => ({ id: r.id, code: r.code, name: r.name })), mustChangePassword: true };
    });
  } catch (error) {
    await deps.deleteAuthLogin(authUserId); // never leave a login that is not linked to staff
    throw error;
  }
}

export async function onboardStaffLoginHandler(req: NextRequest, { staffId }: { staffId: string }) {
  try {
    const auth = await requireAllPermissions(req, [PERMISSIONS.USERS.CREATE, PERMISSIONS.STAFF.USER_LINK_MANAGE, PERMISSIONS.USERS.ROLE_MANAGE]);
    let body: unknown;
    try { body = await req.json(); } catch { throw new ValidationError('Invalid JSON request body.'); }
    return successResponse(await onboardStaffLogin(auth, staffId, body), 201);
  } catch (error) { return errorResponse(error); }
}
