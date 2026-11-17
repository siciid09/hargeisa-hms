import { NextRequest } from 'next/server';
import { createRemoteJWKSet, errors as JoseErrors, jwtVerify } from 'jose';
import { AppError, PasswordChangeRequiredError, UnauthorizedError } from './errors';
import { query } from './database';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from './staff-access';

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
  const authHeader = req.headers.get('Authorization');
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header. Token required.');
  }

  const token = authHeader.split(' ')[1];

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
    }>(
      `
        SELECT
          s.organization_id,
          o.name AS organization_name,
          r.code AS role_code,
          r.name AS role_name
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
  const authHeader = req.headers.get('Authorization');

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header. Token required.');
  }

  const token = authHeader.split(' ')[1];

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
