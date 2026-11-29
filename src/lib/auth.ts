import { NextRequest } from 'next/server';
import { createRemoteJWKSet, errors as JoseErrors, jwtVerify } from 'jose';
import { AppError, MfaRequiredError, PasswordChangeRequiredError, UnauthorizedError } from './errors';
import { ADMIN_ROLE_SQL, MFA_ENROLLED_SQL, mfaStep } from './mfa-policy';
import { query } from './database';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from './staff-access';
import { readBearerToken } from './session-cookies';

export interface AuthContext {
  userId: string;
  organizationId: string;
  organizationName: string;
  role: string;
  roleName: string;
}

const supabaseUrl = process.env.SUPABASE_URL;
if (!supabaseUrl) {
  throw new Error('CRITICAL: SUPABASE_URL is not set in environment variables.');
}

const JWKS = createRemoteJWKSet(
  new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`)
);

export async function getAuthContext(req: NextRequest): Promise<AuthContext> {
  // The Bearer header, or the httpOnly session cookie when the header is the placeholder.
  const token = readBearerToken(req);
  if (!token) {
    throw new UnauthorizedError('Missing or invalid Authorization header. Token required.');
  }

  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `${supabaseUrl}/auth/v1`,
      audience: 'authenticated',
      algorithms: ['ES256'],
    });

    if (!payload.sub) {
      throw new UnauthorizedError('Invalid token payload: missing user ID claim.');
    }

    // Accounts created with a temporary password may only change it (POST /profile/password,
    // which does not use this context). app_metadata is server-controlled and signed in the JWT.
    if ((payload.app_metadata as { must_change_password?: unknown } | undefined)?.must_change_password === true) {
      throw new PasswordChangeRequiredError();
    }

    // Resolve tenant and role from the active database assignment. JWT metadata and
    // browser supplied organization values are not authoritative for HMS access.
    const requestedOrganizationId = req.headers.get('X-Organization-Id');
    if (
      requestedOrganizationId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedOrganizationId)
    ) {
      throw new UnauthorizedError('Invalid organization context.');
    }
    const assignment = await query<{
      organization_id: string;
      organization_name: string;
      role_code: string;
      role_name: string;
      mfa_enrolled: boolean;
      is_admin: boolean;
    }>(
      `
        SELECT
          s.organization_id,
          o.name AS organization_name,
          r.code AS role_code,
          r.name AS role_name,
          ${MFA_ENROLLED_SQL('u.auth_user_id')} AS mfa_enrolled,
          ${ADMIN_ROLE_SQL('u.auth_user_id')} AS is_admin
        FROM hms.app_users u
        INNER JOIN hms.staff s ON s.user_id = u.id
        INNER JOIN hms.user_roles ur ON ur.user_id = u.id
        INNER JOIN hms.roles r ON r.id = ur.role_id
        INNER JOIN hms.organizations o ON o.id = s.organization_id
        WHERE u.auth_user_id = $1
          AND u.status = 'active'
          AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
          AND ur.active = true
          AND r.active = true
          AND (ur.starts_at IS NULL OR ur.starts_at <= now())
          AND (ur.ends_at IS NULL OR ur.ends_at >= now())
          AND (r.organization_id = s.organization_id OR r.organization_id IS NULL)
          AND ($2::uuid IS NULL OR s.organization_id = $2::uuid)
        ORDER BY
          (r.organization_id = s.organization_id) DESC,
          r.is_system_role ASC,
          r.name ASC,
          ur.id ASC
        LIMIT 1;
      `,
      [payload.sub, requestedOrganizationId]
    );

    const context = assignment.rows[0];
    if (!context) {
      throw new UnauthorizedError('No active hospital organization and role are assigned to this account.');
    }

    // Authenticator rule (lib/mfa-policy.ts): checked on every request, so it applies at once.
    const step = mfaStep({ enrolled: context.mfa_enrolled, admin: context.is_admin }, payload.aal);
    if (step) {
      throw new MfaRequiredError(step === 'setup');
    }

    return {
      userId: payload.sub,
      organizationId: context.organization_id,
      organizationName: context.organization_name,
      role: context.role_code,
      roleName: context.role_name,
    };
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (error instanceof JoseErrors.JWTExpired) {
      throw new UnauthorizedError('Authentication token has expired.');
    }

    if (
      error instanceof JoseErrors.JWSSignatureVerificationFailed ||
      error instanceof JoseErrors.JWTClaimValidationFailed ||
      error instanceof JoseErrors.JWTInvalid ||
      error instanceof JoseErrors.JWSInvalid ||
      error instanceof JoseErrors.JWKSNoMatchingKey
    ) {
      throw new UnauthorizedError('Invalid authentication token.');
    }

    console.error('Unexpected authentication error:', error);
    throw new UnauthorizedError('Failed to verify authentication token.');
  }
}

/**
 * Verify a Supabase access token and return its authenticated subject without
 * requiring the hospital staff/role context used by staff-facing APIs.
 * Patient portal routes must resolve that subject to their own patient link
 * before returning any patient data.
 */
export async function getAuthenticatedUserId(req: NextRequest): Promise<string> {
  // The Bearer header, or the httpOnly session cookie when the header is the placeholder.
  const token = readBearerToken(req);
  if (!token) {
    throw new UnauthorizedError('Missing or invalid Authorization header. Token required.');
  }

  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `${supabaseUrl}/auth/v1`,
      audience: 'authenticated',
      algorithms: ['ES256'],
    });

    if (!payload.sub) {
      throw new UnauthorizedError('Invalid token payload: missing user ID claim.');
    }

    return payload.sub;
  } catch (error: unknown) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }

    if (error instanceof JoseErrors.JWTExpired) {
      throw new UnauthorizedError('Authentication token has expired.');
    }

    if (
      error instanceof JoseErrors.JWSSignatureVerificationFailed ||
      error instanceof JoseErrors.JWTClaimValidationFailed ||
      error instanceof JoseErrors.JWTInvalid ||
      error instanceof JoseErrors.JWSInvalid ||
      error instanceof JoseErrors.JWKSNoMatchingKey
    ) {
      throw new UnauthorizedError('Invalid authentication token.');
    }

    console.error('Unexpected authentication error:', error);
    throw new UnauthorizedError('Failed to verify authentication token.');
  }
}

/**
 * The verified access token for the sign-in steps that run before the full staff context: setting
 * up or confirming the authenticator. Returns the token itself (for calls to Supabase Auth made on
 * the user's behalf), its user id and its assurance level (aal1 = password only, aal2 = with code).
 */
export async function verifySignInToken(req: NextRequest): Promise<{ token: string; userId: string; aal: string | null }> {
  const token = readBearerToken(req);
  if (!token) {
    throw new UnauthorizedError('Missing or invalid Authorization header. Token required.');
  }
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `${supabaseUrl}/auth/v1`,
      audience: 'authenticated',
      algorithms: ['ES256'],
    });
    if (!payload.sub) {
      throw new UnauthorizedError('Invalid token payload: missing user ID claim.');
    }
    return { token, userId: payload.sub, aal: typeof payload.aal === 'string' ? payload.aal : null };
  } catch (error: unknown) {
    if (error instanceof AppError) throw error;
    if (error instanceof JoseErrors.JWTExpired) throw new UnauthorizedError('Authentication token has expired.');
    throw new UnauthorizedError('Invalid authentication token.');
  }
}
