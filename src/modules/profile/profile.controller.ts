import { NextRequest, NextResponse } from 'next/server';

import {
  changePasswordService,
  getProfileService,
  ProfileServiceError,
  updateProfileService,
} from './profile.service';

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': process.env.CORS_ALLOWED_ORIGIN ?? '*',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Accept, X-Client, X-Client-Version, X-Organization-Id, X-Facility-Id',
    'Access-Control-Allow-Methods':
      'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
  };
}

function jsonResponse(body: unknown, status = 200): NextResponse {
  const response = NextResponse.json(body, { status });

  for (const [key, value] of Object.entries(corsHeaders())) {
    response.headers.set(key, value);
  }

  return response;
}

function successResponse(data: unknown, status = 200): NextResponse {
  return jsonResponse(
    {
      success: true,
      data,
      error: null,
    },
    status,
  );
}

function errorResponse(error: unknown): NextResponse {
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
  const header = req.headers.get('authorization');

  if (!header || !header.startsWith('Bearer ')) {
    throw new ProfileServiceError(
      'MISSING_ACCESS_TOKEN',
      401,
      'Authorization token is required.',
    );
  }

  const token = header.substring('Bearer '.length).trim();

  if (!token) {
    throw new ProfileServiceError(
      'MISSING_ACCESS_TOKEN',
      401,
      'Authorization token is required.',
    );
  }

  return token;
}

export function optionsHandler(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(),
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
    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}
