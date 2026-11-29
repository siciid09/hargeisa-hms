// Go-live security (2026-11-29): the web app keeps its session tokens in httpOnly cookies, out of
// reach of page scripts. Our sign-in screen asks for this with the header `X-Client: hms-web`; the
// browser then only holds the placeholder "cookie" where the token used to be and keeps sending
// `Authorization: Bearer cookie` (and `{ refreshToken: "cookie" }` to /auth/refresh). The server
// swaps the placeholder for the cookie. Because the placeholder travels in a custom header, a page
// on another site cannot use the cookies (no CORS for it, and SameSite=Strict on top).
// Other clients (scripts, the patient app) are unchanged: they get and send real tokens.
import type { NextRequest, NextResponse } from 'next/server';

export const TOKEN_IN_COOKIE = 'cookie';
export const WEB_CLIENT_HEADER = 'x-client';
export const WEB_CLIENT_VALUE = 'hms-web';

/** Secure cookies everywhere except `next dev`; HMS_INSECURE_COOKIES=1 allows plain-http LAN tests. */
function secureCookies() {
  return process.env.NODE_ENV === 'production' && process.env.HMS_INSECURE_COOKIES !== '1';
}
export const accessCookieName = () => (secureCookies() ? '__Host-hms-at' : 'hms-at');
export const refreshCookieName = () => (secureCookies() ? '__Secure-hms-rt' : 'hms-rt');
const REFRESH_PATH = '/api/v1/auth';
const REFRESH_MAX_AGE = 30 * 24 * 60 * 60;

// Some routes hand on a plain `new Request(…)` (no parsed `cookies`), so fall back to the header.
type RequestLike = Pick<NextRequest, 'headers'> & { cookies?: Pick<NextRequest['cookies'], 'get'> };

function cookieValue(req: RequestLike, name: string): string | null {
  const parsed = req.cookies?.get?.(name)?.value;
  if (parsed) return parsed;
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()) || null; } catch { return null; }
    }
  }
  return null;
}

/** The access token for this request: the Bearer header, or the cookie when the header is the placeholder. */
export function readBearerToken(req: RequestLike): string | null {
  const header = req.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const value = header.slice('Bearer '.length).trim();
  if (!value) return null;
  if (value !== TOKEN_IN_COOKIE) return value;
  return cookieValue(req, accessCookieName());
}

/** The refresh token: a real one from the body, or the cookie when the body holds the placeholder. */
export function readRefreshToken(req: RequestLike, fromBody: string): string | null {
  if (fromBody !== TOKEN_IN_COOKIE) return fromBody;
  return cookieValue(req, refreshCookieName());
}

export function usesCookieSession(req: RequestLike) {
  return req.headers.get(WEB_CLIENT_HEADER)?.toLowerCase() === WEB_CLIENT_VALUE
    || (req.headers.get('authorization') ?? '').trim() === `Bearer ${TOKEN_IN_COOKIE}`;
}

type Tokens = { accessToken?: string | null; refreshToken?: string | null; expiresIn?: number | null };

/** Put the tokens in httpOnly cookies on the response. */
export function setSessionCookies(response: NextResponse, tokens: Tokens) {
  const secure = secureCookies();
  if (tokens.accessToken) {
    response.cookies.set(accessCookieName(), tokens.accessToken, {
      httpOnly: true, secure, sameSite: 'strict', path: '/',
      maxAge: Math.max(60, Math.min(tokens.expiresIn ?? 3600, 24 * 60 * 60)),
    });
  }
  if (tokens.refreshToken) {
    response.cookies.set(refreshCookieName(), tokens.refreshToken, {
      httpOnly: true, secure, sameSite: 'strict', path: REFRESH_PATH, maxAge: REFRESH_MAX_AGE,
    });
  }
}

export function clearSessionCookies(response: NextResponse) {
  const secure = secureCookies();
  response.cookies.set(accessCookieName(), '', { httpOnly: true, secure, sameSite: 'strict', path: '/', maxAge: 0 });
  response.cookies.set(refreshCookieName(), '', { httpOnly: true, secure, sameSite: 'strict', path: REFRESH_PATH, maxAge: 0 });
}

/** The session as the browser may see it: tokens replaced by the placeholder. */
export function withoutTokens<T extends Tokens>(result: T): T {
  return {
    ...result,
    accessToken: result.accessToken ? TOKEN_IN_COOKIE : result.accessToken,
    refreshToken: result.refreshToken ? TOKEN_IN_COOKIE : result.refreshToken,
  };
}
