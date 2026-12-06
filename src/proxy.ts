// Front-door API guard (defence in depth). Every /api/v1 request must carry a Bearer token,
// except the public auth endpoints and CORS preflights; otherwise it is refused with 401
// before any route handler (or its input validation) runs. Handlers still verify the token,
// the active staff assignment and the permission themselves.
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/** Endpoints that are reachable without a token, by design. */
export const PUBLIC_API_ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ['POST', '/api/v1/auth/login'],
  ['POST', '/api/v1/auth/register'],
  ['POST', '/api/v1/auth/register-with-code'], // patient app: only with a valid reception code
  ['POST', '/api/v1/auth/refresh'],
  ['POST', '/api/v1/auth/logout'], // no-op without a token
];

export function isPublicApiRequest(method: string, pathname: string) {
  if (method === 'OPTIONS') return true;
  const path = pathname.replace(/\/+$/, '');
  return PUBLIC_API_ROUTES.some(([m, p]) => m === method && p === path);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublicApiRequest(request.method, pathname)) return NextResponse.next();
  const header = request.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+/.test(header)) {
    return NextResponse.json(
      { success: false, data: null, error: { code: 'UnauthorizedError', message: 'Missing or invalid Authorization header. Token required.' } },
      { status: 401, headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer' } },
    );
  }
  return NextResponse.next();
}

export const config = { matcher: '/api/v1/:path*' };
