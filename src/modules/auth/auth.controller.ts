import { NextRequest, NextResponse } from 'next/server';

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

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin':
        process.env.CORS_ALLOWED_ORIGIN ?? '*',
    'Access-Control-Allow-Headers':
        'Content-Type, Authorization, Accept, X-Client, X-Client-Version, X-Organization-Id, X-Facility-Id',
    'Access-Control-Allow-Methods':
        'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Cache-Control':
        'no-store',
  };
}

function jsonResponse(
  body: unknown,
  status = 200
): NextResponse {
  const response =
      NextResponse.json(
    body,
    { status }
  );

  const headers =
      corsHeaders();

  for (
    const [key, value]
    of Object.entries(headers)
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
): NextResponse {
  return jsonResponse(
    {
      success: true,
      data,
      error: null,
    },
    status
  );
}

function errorResponse(
  error: unknown
): NextResponse {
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

export function optionsHandler(): NextResponse {
  return new NextResponse(
    null,
    {
      status: 204,
      headers: corsHeaders(),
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

    const result =
        await login(
      parsed.data
    );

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

    const result =
        await register(
      parsed.data
    );

    authUserId =
        result.userId;

    return successResponse(
      result,
      result.accessToken
          ? 201
          : 202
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
    const header =
        req.headers.get(
      'authorization'
    );

    if (
      !header ||
      !header.startsWith(
        'Bearer '
      )
    ) {
      return successResponse(
        {
          loggedOut: true,
        },
        200
      );
    }

    const token =
        header.substring(
      'Bearer '.length
    ).trim();

    await logout(
      token
    );

    return successResponse(
      {
        loggedOut: true,
      },
      200
    );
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

    const result =
        await refresh(
      parsed.data.refreshToken
    );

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
    const header =
        req.headers.get(
      'authorization'
    );

    if (
      !header ||
      !header.startsWith(
        'Bearer '
      )
    ) {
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

    const token =
        header.substring(
      'Bearer '.length
    ).trim();

    const result =
        await getCurrentUser(
      token
    );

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