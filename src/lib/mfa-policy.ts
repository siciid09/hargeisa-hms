// Authenticator (TOTP) sign-in rule (owner decision 2026-11-29, migration 20261205):
//   - optional for everyone; once switched on, every sign-in must confirm a 6-digit code;
//   - always required for administrators (role code 'admin', or '<org>-admin' in other hospitals).
// A session that confirmed its code carries aal = 'aal2' in the Supabase access token.

/** SQL: is this auth user an administrator? The argument is the SQL expression for the auth user id. */
export const ADMIN_ROLE_SQL = (authUserIdExpr: string) => `EXISTS (
  SELECT 1 FROM hms.app_users au
  JOIN hms.user_roles aur ON aur.user_id = au.id
  JOIN hms.roles ar ON ar.id = aur.role_id
  WHERE au.auth_user_id = ${authUserIdExpr}
    AND aur.active = true AND ar.active = true
    AND (aur.starts_at IS NULL OR aur.starts_at <= now())
    AND (aur.ends_at IS NULL OR aur.ends_at >= now())
    AND (ar.code = 'admin' OR ar.code LIKE '%-admin'))`;

export const MFA_ENROLLED_SQL = (authUserIdExpr: string) =>
  `EXISTS (SELECT 1 FROM hms.user_mfa m WHERE m.auth_user_id = ${authUserIdExpr})`;

export type MfaStep = 'verify' | 'setup' | null;

/** What this session still has to do: confirm its code, set one up (administrators), or nothing. */
export function mfaStep(policy: { enrolled: boolean; admin: boolean }, aal: unknown): MfaStep {
  if (aal === 'aal2') return null;
  if (policy.enrolled) return 'verify';
  if (policy.admin) return 'setup';
  return null;
}
