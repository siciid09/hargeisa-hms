import { headers } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

import { buildCorsHeaders } from '@/lib/cors';
import { readBearerToken, setSessionCookies, TOKEN_IN_COOKIE, usesCookieSession } from '@/lib/session-cookies';

import {
  changePasswordService,
  getProfileService,
  ProfileServiceError,
  updateProfileService,
} from './profile.service';

async function corsHeaders(): Promise<Record<string, string>> {
  return buildCorsHeaders((await headers()).get('origin'));
}

async function jsonResponse(body: unknown, status = 200): Promise<NextResponse> {
  const response = NextResponse.json(body, { status });

  for (const [key, value] of Object.entries(await corsHeaders())) {
    response.headers.set(key, value);
  }

  return response;
}

function successResponse(data: unknown, status = 200): Promise<NextResponse> {
  return jsonResponse(
    {
      success: true,
      data,
      error: null,
    },
    status,
  );
}

function errorResponse(error: unknown): Promise<NextResponse> {
  if (error instanceof ProfileServiceError) {
    return jsonResponse(
      {
        success: false,
        data: null,
        error: {
          code: error.code,
          message: error.message,
        },
      },
      error.statusCode,
    );
  }

  if (error instanceof SyntaxError) {
    return jsonResponse(
      {
        success: false,
        data: null,
        error: {
          code: 'INVALID_JSON',
          message: 'Invalid JSON request body.',
        },
      },
      400,
    );
  }

  console.error('[PROFILE API ERROR]', error);

  return jsonResponse(
    {
      success: false,
      data: null,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected server error occurred.',
      },
    },
    500,
  );
}

function getBearerToken(req: NextRequest): string {
  // The Bearer header, or the httpOnly session cookie when the header is the placeholder.
  const token = readBearerToken(req);

  if (!token) {
    throw new ProfileServiceError(
      'MISSING_ACCESS_TOKEN',
      401,
      'Authorization token is required.',
    );
  }

  return token;
}

export async function optionsHandler(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: await corsHeaders(),
  });
}

export async function getProfileHandler(
  req: NextRequest,
): Promise<NextResponse> {
  try {
    const token = getBearerToken(req);
    const result = await getProfileService(token);
    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateProfileHandler(
  req: NextRequest,
): Promise<NextResponse> {
  try {
    const token = getBearerToken(req);
    const body = await req.json();
    const result = await updateProfileService(token, body);
    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function changePasswordHandler(
  req: NextRequest,
): Promise<NextResponse> {
  try {
    const token = getBearerToken(req);
    const body = await req.json();
    const result = await changePasswordService(token, body);
    // A new session (old sign-in, see changePasswordService) goes into the cookies for our web app.
    if (result.session && usesCookieSession(req)) {
      const response = await successResponse({ ...result, session: { accessToken: TOKEN_IN_COOKIE, refreshToken: TOKEN_IN_COOKIE } });
      setSessionCookies(response, result.session);
      return response;
    }
    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}
