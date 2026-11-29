import { isPublicSignupEnabled } from '@/modules/system-settings/public-signup';
import { guardLogin, guardRegister, TooManyAttemptsError } from '@/lib/login-rate-limit';
import { stepAfterPassword } from '@/modules/mfa/mfa.service';
import { headers } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

import { buildCorsHeaders } from '@/lib/cors';
import {
  clearSessionCookies,
  readBearerToken,
  readRefreshToken,
  setSessionCookies,
  usesCookieSession,
  withoutTokens,
} from '@/lib/session-cookies';

import {
  AuthServiceError,
  deleteAuthUser,
  getCurrentUser,
  login,
  logout,
  refresh,
  register,
} from './auth.service';

import {
  loginSchema,
  refreshSchema,
  registerSchema,
} from './auth.validation';

async function corsHeaders(): Promise<Record<string, string>> {
  return buildCorsHeaders(
    (await headers()).get('origin')
  );
}

async function jsonResponse(
  body: unknown,
  status = 200
): Promise<NextResponse> {
  const response =
      NextResponse.json(
    body,
    { status }
  );

  const cors =
      await corsHeaders();

  for (
    const [key, value]
    of Object.entries(cors)
  ) {
    response.headers.set(
      key,
      value
    );
  }

  return response;
}

function successResponse(
  data: unknown,
  status = 200
): Promise<NextResponse> {
  return jsonResponse(
    {
      success: true,
      data,
      error: null,
    },
    status
  );
}

async function errorResponse(
  error: unknown
): Promise<NextResponse> {
  if (error instanceof TooManyAttemptsError) {
    const response = await jsonResponse(
      { success: false, data: null, error: { code: 'TOO_MANY_ATTEMPTS', message: error.message } },
      429
    );
    const retryAfter = (error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (retryAfter) response.headers.set('Retry-After', String(retryAfter));
    return response;
  }

  if (
    error instanceof
    AuthServiceError
  ) {
    return jsonResponse(
      {
        success: false,
        data: null,
        error: {
          code:
              error.code,
          message:
              error.message,
        },
      },
      error.statusCode
    );
  }

  if (
    error instanceof
    SyntaxError
  ) {
    return jsonResponse(
      {
        success: false,
        data: null,
        error: {
          code:
              'INVALID_JSON',
          message:
              'Invalid JSON request body.',
        },
      },
      400
    );
  }

  // Log the cause (never request bodies or tokens) so 500s are diagnosable.
  console.error(
    '[AUTH API ERROR]',
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : 'Non-Error thrown'
  );

  return jsonResponse(
    {
      success: false,
      data: null,
      error: {
        code:
            'INTERNAL_SERVER_ERROR',
        message:
            'An unexpected server error occurred.',
      },
    },
    500
  );
}

export async function optionsHandler(): Promise<NextResponse> {
  return new NextResponse(
    null,
    {
      status: 204,
      headers: await corsHeaders(),
    }
  );
}

export async function loginHandler(
  req: NextRequest
): Promise<NextResponse> {
  try {
    const body =
        await req.json();

    const parsed =
        loginSchema.safeParse(
      body
    );

    if (!parsed.success) {
      return jsonResponse(
        {
          success: false,
          data: null,
          error: {
            code:
                'VALIDATION_ERROR',
            message:
                parsed.error
                    .issues[0]
                    ?.message ??
                'Invalid login data.',
            details:
                parsed.error.issues,
          },
        },
        422
      );
    }

    const signedIn =
        await guardLogin(req, parsed.data.identifier, () => login(
      parsed.data
    ));
    // 'verify': confirm the authenticator code next; 'setup': administrators set one up first.
    const result = { ...signedIn, mfaStep: await stepAfterPassword(signedIn.userId) };

    // Our web app keeps the tokens in httpOnly cookies; other clients get them in the body.
    if (usesCookieSession(req)) {
      const response = await successResponse(withoutTokens(result), 200);
      setSessionCookies(response, result);
      return response;
    }

    return successResponse(
      result,
      200
    );
  } catch (error) {
    return errorResponse(
      error
    );
  }
}

export async function registerHandler(
  req: NextRequest
): Promise<NextResponse> {
  let authUserId:
      | string
      | null = null;

  try {
    // Admin switch (Settings > Security > Public sign-up). ON unless an administrator turns it off.
    if (!(await isPublicSignupEnabled())) {
      return jsonResponse({ success: false, data: null, error: { code: 'SIGNUP_DISABLED', message: 'Public sign-up is turned off. Ask the hospital to create your account.' } }, 403);
    }
    const body =
        await req.json();

    const parsed =
        registerSchema.safeParse(
      body
    );

    if (!parsed.success) {
      return jsonResponse(
        {
          success: false,
          data: null,
          error: {
            code:
                'VALIDATION_ERROR',
            message:
                parsed.error
                    .issues[0]
                    ?.message ??
                'Invalid registration data.',
            details:
                parsed.error.issues,
          },
        },
        422
      );
    }

    await guardRegister(req);

    const result =
        await register(
      parsed.data
    );

    authUserId =
        result.userId;

    const status = result.accessToken ? 201 : 202;
    if (usesCookieSession(req) && result.accessToken) {
      const response = await successResponse(withoutTokens(result), status);
      setSessionCookies(response, result);
      return response;
    }

    return successResponse(
      result,
      status
    );
  } catch (error) {
    if (authUserId) {
      try {
        await deleteAuthUser(
          authUserId
        );
      } catch (_) {}
    }

    return errorResponse(
      error
    );
  }
}

export async function logoutHandler(
  req: NextRequest
): Promise<NextResponse> {
  try {
    const token = readBearerToken(req);
    if (token) {
      // Signing out still clears the cookies if the session had already ended at the provider.
      await logout(token).catch(() => undefined);
    }

    const response = await successResponse(
      {
        loggedOut: true,
      },
      200
    );
    clearSessionCookies(response);
    return response;
  } catch (error) {
    return errorResponse(
      error
    );
  }
}

export async function refreshHandler(
  req: NextRequest
): Promise<NextResponse> {
  try {
    const body =
        await req.json();

    const parsed =
        refreshSchema.safeParse(
      body
    );

    if (!parsed.success) {
      return jsonResponse(
        {
          success: false,
          data: null,
          error: {
            code:
                'VALIDATION_ERROR',
            message:
                parsed.error
                    .issues[0]
                    ?.message ??
                'Refresh token is required.',
            details:
                parsed.error.issues,
          },
        },
        422
      );
    }

    const refreshToken = readRefreshToken(req, parsed.data.refreshToken);
    if (!refreshToken) {
      const response = await jsonResponse(
        { success: false, data: null, error: { code: 'SESSION_EXPIRED', message: 'Your session has expired. Please sign in again.' } },
        401
      );
      clearSessionCookies(response);
      return response;
    }

    const result =
        await refresh(
      refreshToken
    );

    if (parsed.data.refreshToken !== refreshToken) {
      const response = await successResponse(withoutTokens(result), 200);
      setSessionCookies(response, result);
      return response;
    }

    return successResponse(
      result,
      200
    );
  } catch (error) {
    return errorResponse(
      error
    );
  }
}

export async function meHandler(
  req: NextRequest
): Promise<NextResponse> {
  try {
    const token = readBearerToken(req);

    if (!token) {
      return jsonResponse(
        {
          success: false,
          data: null,
          error: {
            code:
                'MISSING_ACCESS_TOKEN',
            message:
                'Authorization token is required.',
          },
        },
        401
      );
    }

    const result =
        await getCurrentUser(
      token
    );

    return successResponse(
      usesCookieSession(req) ? withoutTokens(result) : result,
      200
    );
  } catch (error) {
    return errorResponse(
      error
    );
  }
}