// Authenticator sign-in API (see mfa.service.ts). These run with a password-only session, before the
// full staff context (which refuses such sessions while the authenticator rule applies).
//   GET  /api/v1/auth/mfa                    status
//   POST /api/v1/auth/mfa/setup              new authenticator (QR code + key)
//   POST /api/v1/auth/mfa/confirm            { code, factorId? }  -> stronger session (+ backup codes the first time)
//   POST /api/v1/auth/mfa/backup-code        { code }             -> old authenticator removed; set up a new one
//   POST /api/v1/auth/mfa/turn-off           non-administrators only, after a confirmed code
import type { NextRequest } from 'next/server';

import { verifySignInToken } from '@/lib/auth';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { setSessionCookies, TOKEN_IN_COOKIE, usesCookieSession } from '@/lib/session-cookies';

import { confirm, startSetup, status, turnOff, redeemBackupCode } from './mfa.service';

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function mfaStatusHandler(req: NextRequest) {
  try {
    return successResponse(await status(await verifySignInToken(req)));
  } catch (error) { return errorResponse(error); }
}

export async function mfaActionHandler(req: NextRequest, action: string) {
  try {
    const signIn = await verifySignInToken(req);
    const body = await readBody(req);
    if (action === 'setup') return successResponse(await startSetup(signIn));
    if (action === 'backup-code') return successResponse(await redeemBackupCode(signIn, body));
    if (action === 'turn-off') return successResponse(await turnOff(signIn));
    if (action === 'confirm') {
      const result = await confirm(signIn, body);
      // Our web app keeps the stronger session in the httpOnly cookies; other clients get it here.
      if (usesCookieSession(req)) {
        const response = successResponse({ ...result, session: { ...result.session, accessToken: TOKEN_IN_COOKIE, refreshToken: TOKEN_IN_COOKIE } });
        setSessionCookies(response, result.session);
        return response;
      }
      return successResponse(result);
    }
    throw new NotFoundError(`Unknown authenticator action '${action}'.`);
  } catch (error) { return errorResponse(error); }
}
