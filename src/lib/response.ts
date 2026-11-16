import { NextResponse } from 'next/server';
import { AppError } from './errors';

/**
 * Standard pagination metadata returned by list/search endpoints.
 *
 * Example:
 * {
 *   total: 125,
 *   page: 2,
 *   limit: 20,
 *   totalPages: 7
 * }
 */
export interface PaginatedMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * Standard API response contract used throughout the HMS.
 *
 * Every successful response:
 * {
 *   success: true,
 *   data: ...
 * }
 *
 * Every error response:
 * {
 *   success: false,
 *   error: {
 *     message: "...",
 *     code: "..."
 *   }
 * }
 *
 * `details` is intentionally `unknown` because different
 * validation/error sources may return different structures
 * without introducing unsafe `any` types.
 */
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    message: string;
    code: string;
    details?: unknown;
  };
  meta?: PaginatedMeta;
}

/**
 * Creates a standardized successful API response.
 *
 * Used by controllers across every HMS module.
 *
 * @param data - Data returned to the client
 * @param statusCode - HTTP status code, default 200
 * @param meta - Optional pagination metadata
 */
export function successResponse<T>(
  data: T,
  statusCode: number = 200,
  meta?: PaginatedMeta
): NextResponse<ApiResponse<T>> {
  const response: ApiResponse<T> = {
    success: true,
    data,
  };

  if (meta !== undefined) {
    response.meta = meta;
  }

  return NextResponse.json(response, {
    status: statusCode,
  });
}

/**
 * Creates a standardized error API response.
 *
 * AppError instances preserve their intended HTTP status,
 * error code, message, and optional details.
 *
 * Unknown/unexpected errors are intentionally converted
 * into a generic 500 response so database internals,
 * SQL statements, credentials, stack traces, and other
 * sensitive implementation details are not exposed to
 * API clients.
 */
export function errorResponse(
  error: unknown
): NextResponse<ApiResponse<null>> {
  console.error('[API Error]:', error);

  if (error instanceof AppError) {
    const response: ApiResponse<null> = {
      success: false,
      error: {
        message: error.message,
        code: error.name,
        ...(error.details !== undefined
          ? { details: error.details }
          : {}),
      },
    };

    return NextResponse.json(response, {
      status: error.statusCode,
    });
  }

  const response: ApiResponse<null> = {
    success: false,
    error: {
      message: 'An unexpected internal server error occurred.',
      code: 'InternalServerError',
    },
  };

  return NextResponse.json(response, {
    status: 500,
  });
}