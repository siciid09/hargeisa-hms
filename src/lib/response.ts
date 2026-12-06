import { NextResponse } from 'next/server';
import { AppError } from './errors';
// Plain-words form errors for every API schema (hand test note 97).
import './plain-errors';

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

    const retryAfter = error.statusCode === 429 ? (error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds : undefined;
    return NextResponse.json(response, {
      status: error.statusCode,
      ...(retryAfter ? { headers: { 'Retry-After': String(retryAfter) } } : {}),
    });
  }

  const mapped = mapDatabaseClientError(error);
  if (mapped) {
    return NextResponse.json<ApiResponse<null>>(
      { success: false, error: { message: mapped.message, code: mapped.code } },
      { status: mapped.status }
    );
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

/**
 * PostgreSQL errors caused by the request itself (malformed values, broken references,
 * duplicates, rule violations) are client errors, not server failures. Map the common
 * SQLSTATEs to 4xx with generic messages; constraint/table names and SQL never leave
 * the server (they stay in the server log above). Anything else remains a 500.
 */
const DATABASE_CLIENT_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  '22P02': { status: 400, code: 'ValidationError', message: 'A request value has an invalid format (for example, an identifier that is not a valid UUID).' },
  '22007': { status: 400, code: 'ValidationError', message: 'A date or time value has an invalid format.' },
  '22008': { status: 400, code: 'ValidationError', message: 'A date or time value is out of range.' },
  '22003': { status: 400, code: 'ValidationError', message: 'A numeric value is out of range.' },
  '22001': { status: 400, code: 'ValidationError', message: 'A text value is too long.' },
  '23502': { status: 400, code: 'ValidationError', message: 'A required value is missing.' },
  '23503': { status: 400, code: 'ValidationError', message: 'The request references a record that does not exist or cannot be changed because other records depend on it.' },
  '23514': { status: 400, code: 'ValidationError', message: 'The request breaks a data rule for this record.' },
  '23505': { status: 409, code: 'ConflictError', message: 'The request conflicts with an existing record.' },
};

export function mapDatabaseClientError(error: unknown): { status: number; code: string; message: string } | null {
  if (typeof error !== 'object' || error === null) return null;
  const sqlState = (error as { code?: unknown }).code;
  // pg DatabaseError carries a 5-character SQLSTATE plus a severity; ignore other "code" fields.
  if (typeof sqlState !== 'string' || !/^[0-9A-Z]{5}$/.test(sqlState) || !('severity' in error)) return null;
  if (sqlState === 'P0001') return mapBusinessRuleError(error as { message?: unknown; where?: unknown });
  return DATABASE_CLIENT_ERRORS[sqlState] ?? null;
}

/**
 * P0001 = RAISE EXCEPTION from one of this schema's own business-rule triggers (e.g. "Overlapping
 * active prices are not allowed for the same service and currency"). Those messages are written
 * for people, so they are returned as a 409 instead of a generic 500. Only messages raised by
 * hms.* functions are passed through; anything else (or a message wrapping another error) stays a 500.
 */
function mapBusinessRuleError(error: { message?: unknown; where?: unknown }) {
  const message = typeof error.message === 'string' ? error.message.trim() : '';
  const where = typeof error.where === 'string' ? error.where : '';
  if (!message || message.length > 300 || !where.includes('PL/pgSQL function hms.')) return null;
  if (/failed to process the row|SQLSTATE|ERROR:/i.test(message)) return null;
  return { status: 409, code: 'ConflictError', message };
}
