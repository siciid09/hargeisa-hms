import type { NextRequest } from 'next/server';

import { mfaStatusHandler } from '@/modules/mfa/mfa.controller';

export const dynamic = 'force-dynamic';

// GET /api/v1/auth/mfa: what this sign-in still needs (confirm a code, set one up, nothing).
export async function GET(req: NextRequest) {
  return mfaStatusHandler(req);
}
